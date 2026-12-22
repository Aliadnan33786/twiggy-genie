import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import {orderStatus} from './commerce.js';
import {transact} from './store.js';

const reportSchema = z.object({
  issue_type:z.enum(['missing','wrong','damaged','quality']),
  note:z.string().trim().max(300).optional().default(''),
}).strict();
const UNDER_REVIEW_MS = 8_000;
const REVIEW_COMPLETE_MS = 22_000;
const NO_REFUND = 'Simulated review complete. No refund was issued and no payment was processed.';

export class SupportError extends Error {
  constructor(status,message) { super(message); this.name='SupportError'; this.status=status; }
}
function findOrder(state,id) {
  const ownedOrder = typeof id === 'string' && state.orders.find(order=>order.id===id.toLowerCase());
  if (!ownedOrder) throw new SupportError(404,'Order not found.');
  return ownedOrder;
}
function publicCase(report, now) {
  if (!report) return null;
  const elapsed = now - Date.parse(report.created_at);
  const status = elapsed >= REVIEW_COMPLETE_MS ? 'REVIEW_COMPLETE' : elapsed >= UNDER_REVIEW_MS ? 'UNDER_REVIEW' : 'RECEIVED';
  // No ticket content, order details, or customer note is sent outside the demo.
  return {id:report.id,order_id:report.order_id,issue_type:report.issue_type,note:report.note,
    created_at:report.created_at,status,simulated:true,...(status==='REVIEW_COMPLETE'?{resolution:NO_REFUND}:{})};
}
export function getOrderSupport(userId, orderId) {
  return transact(userId,state=>{
    const order = findOrder(state,orderId);
    const now = Date.now();
    const report = state.supportCases?.[order.id];
    return {case:publicCase(report,now),eligible:!report && orderStatus(order,now)==='DELIVERED'};
  });
}
export function createOrderSupport(userId, orderId, input) {
  const {issue_type,note} = reportSchema.parse(input);
  return transact(userId,state=>{
    const order = findOrder(state,orderId);
    const now = Date.now();
    const existing = state.supportCases?.[order.id];
    if (existing) {
      if (existing.issue_type!==issue_type || existing.note!==note) {
        throw new SupportError(409,'This order already has a support case. Open it to track its status.');
      }
      return {case:publicCase(existing,now),eligible:false,created:false};
    }
    if (orderStatus(order,now)!=='DELIVERED') {
      throw new SupportError(409,'Support cases are available after delivery.');
    }
    state.supportCases ??= {};
    const report = {id:'TG-'+randomBytes(8).toString('hex').toUpperCase(),order_id:order.id,
      issue_type,note,created_at:new Date(now).toISOString()};
    // Serialized by the same per-user transaction as order operations.
    state.supportCases[order.id] = report;
    return {case:publicCase(report,now),eligible:false,created:true};
  });
}
