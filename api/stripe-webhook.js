// Stripe webhook — runs at /api/stripe-webhook. Keeps accounts in step with Stripe the moment something happens:
// a one-time search is paid, an edition starts, renews, changes, fails to renew or is cancelled.
// In Stripe → Developers → Webhooks, point an endpoint at https://<your-domain>/api/stripe-webhook with events:
//   checkout.session.completed, checkout.session.async_payment_succeeded, invoice.paid,
//   customer.subscription.updated, customer.subscription.deleted
// The app also confirms purchases when the customer returns from checkout and re-checks subscriptions when a renewal
// date passes, so a missed webhook delays an update rather than losing it. Every write below is idempotent.
const L = require('./_lib');

module.exports.config = { api: { bodyParser: false } };

function rawBody(req) {
  return new Promise((resolve, reject) => { let d = ''; req.setEncoding('utf8'); req.on('data', c => { d += c; }); req.on('end', () => resolve(d)); req.on('error', reject); });
}
// Which account a subscription belongs to: the one already holding it, else the user id stamped on it at checkout.
async function userForSubscription(sub) {
  const rows = await L.q`select user_id from profiles where stripe_subscription_id = ${sub.id}`;
  if (rows[0]) return rows[0].user_id;
  const id = sub.metadata && sub.metadata.user_id;
  if (id && /^[0-9a-f-]{36}$/i.test(id)) { const r = await L.q`select user_id from profiles where user_id = ${id}::uuid`; if (r[0]) return r[0].user_id; }
  return null;
}
// The subscription id sits in a different place on an invoice depending on the Stripe API version.
function invoiceSubscription(inv) {
  const s = inv.subscription || (inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription) || null;
  return typeof s === 'string' ? s : (s && s.id) || null;
}

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).end();
  const raw = await rawBody(req);
  if (!L.verifyStripeSignature(raw, req.headers['stripe-signature'], L.need('STRIPE_WEBHOOK_SECRET'))) return res.status(400).json({ error: 'bad signature' });
  const ev = JSON.parse(raw);
  const o = ev.data && ev.data.object || {};
  try {
    if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
      await L.fulfillSession(o);
    } else if (ev.type === 'invoice.paid' || ev.type === 'customer.subscription.updated' || ev.type === 'customer.subscription.deleted') {
      const subId = ev.type === 'invoice.paid' ? invoiceSubscription(o) : o.id;
      if (subId) {
        // Read the subscription as it is now, not as the event remembers it: events can arrive late or out of order.
        let sub;
        try { sub = await L.stripe(`subscriptions/${subId}`, null, 'GET'); }
        catch (e) { if (e.stripe && e.stripe.code === 'resource_missing') sub = { id: subId, status: 'canceled' }; else throw e; }
        const userId = await userForSubscription(sub);
        if (userId) await L.syncSubscription(userId, sub);
      }
    }
    return res.json({ received: true });
  } catch (e) {
    // 500 makes Stripe retry later, which is what we want for a transient database or network error.
    return res.status(500).json({ error: String(e && e.message || e) });
  }
};
module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
