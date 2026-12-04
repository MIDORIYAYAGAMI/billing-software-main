import { Router, Response } from 'express';
import { db } from '../db';
import { AuthRequest, authenticateToken, requirePermission, requireOwner } from '../middleware/auth';
import { emailManager } from '../services/emailManager';

const router = Router();

// GET /api/bills (query history and drawer shift tallies)
router.get('/', authenticateToken, requirePermission(['access_billing', 'view_transaction_history', 'view_analytics', 'generate_reports', 'manage_employees']), (req, res) => {
  try {
    const bills = db.prepare("SELECT * FROM bills WHERE (cashier_id IS NULL OR cashier_id != 'dev_1') ORDER BY date DESC").all();
    // Parse items JSON in each bill
    const parsedBills = bills.map((b: any) => ({
      ...b,
      items: JSON.parse(b.items || '[]'),
      shop_details: b.shop_details ? JSON.parse(b.shop_details) : null,
      gst_enabled: Boolean(b.gst_enabled)
    }));
    res.json(parsedBills);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/bills (save completed checkout)
router.post('/', authenticateToken, requirePermission('access_billing'), (req: AuthRequest, res: Response) => {
  const {
    id,
    bill_number,
    date,
    customer_phone,
    customer_name,
    customer_email,
    subtotal,
    gst_amount,
    cgst,
    sgst,
    igst,
    total,
    payment_mode,
    amount_received,
    change_amount,
    rounding_adjustment,
    points_earned,
    points_redeemed,
    items,
    shop_details,
    gst_enabled,
    gst_rate,
    customer_gstin,
    pricing_tier,
    reservation_id,
    coupon_code,
    coupon_discount
  } = req.body;

  if (!id || !bill_number || !items || !Array.isArray(items)) {
    return res.status(400).json({ error: 'Missing required fields (id, bill_number, items)' });
  }

  let redeemedCouponToBroadcast: string | null = null;

  // Database transaction for stock updates and bill generation
  const transaction = db.transaction(() => {
    // If this bill is fulfilling an online reservation, mark reservation as 'completed'
    // and track its items so we do not deduct stock twice!
    const reservedItemMap: Record<string, number> = {};
    let resCouponCode: string | null = null;
    if (reservation_id) {
      const resRow = db.prepare('SELECT id, items, status, coupon_code FROM reservations WHERE id = ?').get(reservation_id) as any;
      if (resRow) {
        resCouponCode = resRow.coupon_code || null;
        db.prepare(`
          UPDATE reservations 
          SET status = 'completed', completed_at = ?, completed_by = ? 
          WHERE id = ?
        `).run(date || new Date().toISOString(), req.user?.name || 'Cashier', reservation_id);

        if (resRow.items) {
          try {
            const rItems = JSON.parse(resRow.items);
            for (const ri of rItems) {
              const rId = String(ri.id || '');
              const rSku = String(ri.sku || '');
              const qty = Number(ri.quantity || 0);
              if (rId) reservedItemMap[rId] = (reservedItemMap[rId] || 0) + qty;
              if (rSku) reservedItemMap[rSku] = (reservedItemMap[rSku] || 0) + qty;
            }
          } catch {}
        }
      }
    }

    // Strictly check and redeem coupon if present on bill or reservation
    const targetCouponCode = (coupon_code || resCouponCode || '').toString().trim().toUpperCase();
    if (targetCouponCode) {
      const couponRecord = db.prepare('SELECT * FROM coupons WHERE UPPER(code) = ?').get(targetCouponCode) as any;
      if (couponRecord) {
        if (couponRecord.is_redeemed) {
          throw new Error(`Coupon "${targetCouponCode}" has already been redeemed and cannot be used again.`);
        }
        db.prepare(`
          UPDATE coupons
          SET is_redeemed = 1, redeemed_at = ?, redeemed_bill_id = ?
          WHERE UPPER(code) = ? AND is_redeemed = 0
        `).run(date || new Date().toISOString(), id, targetCouponCode);
        redeemedCouponToBroadcast = targetCouponCode;
      }
    }

    // 1. Insert bill
    db.prepare(`
      INSERT INTO bills (
        id, bill_number, date, cashier_id, cashier_name,
        customer_phone, customer_name, customer_email, subtotal, gst_amount, cgst, sgst, igst,
        total, payment_mode, amount_received, change_amount, rounding_adjustment,
        points_earned, points_redeemed, items, shop_details, gst_enabled, gst_rate,
        customer_gstin, pricing_tier, coupon_code, coupon_discount
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      bill_number,
      date || new Date().toISOString(),
      req.user?.id || null,
      req.user?.name || null,
      customer_phone || null,
      customer_name || null,
      customer_email || null,
      Number(subtotal || 0),
      Number(gst_amount || 0),
      Number(cgst || 0),
      Number(sgst || 0),
      Number(igst || 0),
      Number(total),
      payment_mode || 'cash',
      amount_received !== undefined ? Number(amount_received) : null,
      change_amount !== undefined ? Number(change_amount) : null,
      Number(rounding_adjustment || 0),
      Number(points_earned || 0),
      Number(points_redeemed || 0),
      JSON.stringify(items),
      shop_details ? JSON.stringify(shop_details) : null,
      gst_enabled ? 1 : 0,
      Number(gst_rate || 0),
      customer_gstin || null,
      pricing_tier || 'retail',
      targetCouponCode || null,
      Number(coupon_discount || 0)
    );

    // 2. Deduct product stock & update inventory ledgers / batches
    for (const item of items) {
      const prod = (
        (item.id ? db.prepare('SELECT id, stock FROM products WHERE id = ?').get(item.id) : null) ||
        (item.sku ? db.prepare('SELECT id, stock FROM products WHERE sku = ?').get(item.sku) : null) ||
        (item.id ? db.prepare('SELECT id, stock FROM products WHERE sku = ?').get(item.id) : null)
      ) as any;
      const targetProductId = prod ? prod.id : item.id;

      const reservedQty = (item.id && reservedItemMap[item.id]) || (item.sku && reservedItemMap[item.sku]) || (prod && reservedItemMap[prod.id]) || 0;
      const qtyToDeduct = Math.max(0, item.quantity - reservedQty);

      if (qtyToDeduct > 0 && prod) {
        const newStock = Math.max(0, prod.stock - qtyToDeduct);
        db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(newStock, prod.id);
      }

      // Deduct from pharmacy batch if applicable
      if (item.selectedBatch) {
        db.prepare('UPDATE medicine_batches SET stock_quantity = MAX(0, stock_quantity - ?) WHERE product_id = ? AND batch_number = ?')
          .run(item.quantity, targetProductId, item.selectedBatch);
      }

      // Record transaction movement in inventory ledger
      const ledgerId = `log_${Date.now()}_${targetProductId}_${Math.random().toString(36).substring(2, 6)}`;
      db.prepare(`
        INSERT INTO inventory_ledger (id, product_id, warehouse_id, change_qty, type, reference_id, notes, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        ledgerId,
        targetProductId,
        'wh_main',
        -item.quantity,
        'sale',
        bill_number,
        `Sold via bill #${bill_number}${item.selectedBatch ? ` (Batch: ${item.selectedBatch})` : ''}`,
        date || new Date().toISOString()
      );
    }

    // 3. Update customer details/loyalty/gstin if phone provided
    if (customer_phone) {
      const existingCust = db.prepare('SELECT * FROM customers WHERE phone = ?').get(customer_phone) as any;
      const earned = Number(points_earned || 0);
      const redeemed = Number(points_redeemed || 0);
      const netPoints = earned - redeemed;

      if (existingCust) {
        const newPoints = Math.max(0, existingCust.loyalty_points + netPoints);
        const newTotalSpent = existingCust.total_spent + Number(total);
        const newVisitCount = existingCust.visit_count + 1;
        let newOutstanding = existingCust.outstanding_balance || 0;
        if (payment_mode === 'ledger') {
          newOutstanding += Number(total);
        }
        db.prepare(`
          UPDATE customers
          SET name = ?, loyalty_points = ?, total_spent = ?, visit_count = ?, last_visit = ?, outstanding_balance = ?, gstin = COALESCE(?, gstin), email = COALESCE(?, email)
          WHERE phone = ?
        `).run(
          customer_name || existingCust.name,
          newPoints,
          newTotalSpent,
          newVisitCount,
          date || new Date().toISOString(),
          newOutstanding,
          customer_gstin || null,
          customer_email || null,
          customer_phone
        );
      } else {
        const newOutstanding = payment_mode === 'ledger' ? Number(total) : 0;
        db.prepare(`
          INSERT INTO customers (phone, name, loyalty_points, total_spent, visit_count, last_visit, outstanding_balance, gstin, email)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          customer_phone,
          customer_name || 'Walk-in Customer',
          Math.max(0, netPoints),
          Number(total),
          1,
          date || new Date().toISOString(),
          newOutstanding,
          customer_gstin || null,
          customer_email || null
        );
      }
    }

    // If cashier is on a mobile session, logging in doesn't count for attendance/session actively UNLESS they checkout/bill!
    // So we mark the session as a valid active attendance session immediately upon bill generation.
    if (req.user && req.user.sessionId) {
      db.prepare("UPDATE login_sessions SET is_attendance = 1 WHERE id = ?").run(req.user.sessionId);
    }
  });

  try {
    transaction();

    const createdBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id) as any;
    if (createdBill) {
      createdBill.items = JSON.parse(createdBill.items || '[]');
      createdBill.shop_details = createdBill.shop_details ? JSON.parse(createdBill.shop_details) : null;
      createdBill.gst_enabled = Boolean(createdBill.gst_enabled);
    }

    // Background automated dispatch of digital tax invoice via Email
    const targetCustomerEmail = (customer_email || createdBill?.customer_email || '').trim().toLowerCase();
    if (targetCustomerEmail && targetCustomerEmail.includes('@')) {
      emailManager.sendBillEmail({
        toEmail: targetCustomerEmail,
        customerName: createdBill?.customer_name || undefined,
        customerPhone: createdBill?.customer_phone || undefined,
        billNumber: createdBill?.bill_number || bill_number,
        items: createdBill?.items || items || [],
        total: Number(createdBill?.total || total || 0),
        subtotal: createdBill?.subtotal !== undefined ? Number(createdBill.subtotal) : undefined,
        gstAmount: createdBill?.gst_amount !== undefined ? Number(createdBill.gst_amount) : undefined,
        cgst: createdBill?.cgst !== undefined ? Number(createdBill.cgst) : undefined,
        sgst: createdBill?.sgst !== undefined ? Number(createdBill.sgst) : undefined,
        igst: createdBill?.igst !== undefined ? Number(createdBill.igst) : undefined,
        paymentMode: createdBill?.payment_mode || payment_mode,
        changeAmount: createdBill?.change_amount !== undefined ? Number(createdBill.change_amount) : undefined,
        dateTime: createdBill?.date || date,
        shopDetails: createdBill?.shop_details || shop_details,
      }).catch(err => {
        console.warn('⚠️ [Email] Background bill dispatch failed:', err.message);
      });
    }

    // Broadcast WS update for stock and bills to all connected LAN clients
    const broadcast = req.app.get('broadcast');
    if (broadcast) {
      const allProducts = db.prepare('SELECT * FROM products').all();
      broadcast({ type: 'STOCK_UPDATED', data: allProducts });
      if (req.user && req.user.id !== 'dev_1') {
        broadcast({ type: 'BILL_CREATED', data: createdBill });
      }
      if (redeemedCouponToBroadcast) {
        broadcast({
          type: 'COUPON_REDEEMED',
          data: { code: redeemedCouponToBroadcast, customerPhone: customer_phone || null }
        });
      }
    }

    res.status(201).json({
      bill: createdBill,
      triggerBroadcast: true
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/bills/preview-delete (Owner only: count & total for sales history deletion criteria)
router.post('/preview-delete', authenticateToken, requireOwner, (req: AuthRequest, res: Response) => {
  try {
    const { mode, days, months, startDate, endDate } = req.body;
    let query = "SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as totalAmount, MIN(date) as oldestDate, MAX(date) as newestDate FROM bills WHERE (cashier_id IS NULL OR cashier_id != 'dev_1')";
    const params: any[] = [];

    if (mode === 'days') {
      const numDays = Math.max(1, Number(days) || 1);
      const cutoff = new Date(Date.now() - numDays * 86400000).toISOString();
      query += " AND date < ?";
      params.push(cutoff);
    } else if (mode === 'months') {
      const numMonths = Math.max(1, Number(months) || 1);
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - numMonths);
      query += " AND date < ?";
      params.push(cutoff.toISOString());
    } else if (mode === 'range') {
      if (startDate) {
        query += " AND date >= ?";
        params.push(new Date(startDate).toISOString());
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query += " AND date <= ?";
        params.push(end.toISOString());
      }
    } else if (mode === 'all') {
      // No extra conditions
    } else {
      return res.status(400).json({ error: 'Invalid mode. Use "days", "months", "range", or "all".' });
    }

    const preview = db.prepare(query).get(...params) as any;
    res.json({
      count: preview?.count || 0,
      totalAmount: preview?.totalAmount || 0,
      oldestDate: preview?.oldestDate || null,
      newestDate: preview?.newestDate || null
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/bills/delete-history (Owner only: delete sales history by days, months, range, or all)
router.post('/delete-history', authenticateToken, requireOwner, (req: AuthRequest, res: Response) => {
  try {
    const { mode, days, months, startDate, endDate } = req.body;
    let condition = "(cashier_id IS NULL OR cashier_id != 'dev_1')";
    const params: any[] = [];
    let description = '';

    if (mode === 'days') {
      const numDays = Math.max(1, Number(days) || 1);
      const cutoff = new Date(Date.now() - numDays * 86400000).toISOString();
      condition += " AND date < ?";
      params.push(cutoff);
      description = `older than ${numDays} day${numDays > 1 ? 's' : ''}`;
    } else if (mode === 'months') {
      const numMonths = Math.max(1, Number(months) || 1);
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - numMonths);
      condition += " AND date < ?";
      params.push(cutoff.toISOString());
      description = `older than ${numMonths} month${numMonths > 1 ? 's' : ''}`;
    } else if (mode === 'range') {
      if (!startDate && !endDate) {
        return res.status(400).json({ error: 'Start date or end date required for date range deletion.' });
      }
      if (startDate) {
        condition += " AND date >= ?";
        params.push(new Date(startDate).toISOString());
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        condition += " AND date <= ?";
        params.push(end.toISOString());
      }
      description = `between ${startDate || 'beginning'} and ${endDate || 'now'}`;
    } else if (mode === 'all') {
      description = 'all time';
    } else {
      return res.status(400).json({ error: 'Invalid mode. Use "days", "months", "range", or "all".' });
    }

    // Get count and amount before deleting
    const stats = db.prepare(`SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as totalAmount FROM bills WHERE ${condition}`).get(...params) as any;
    const countToDelete = stats?.count || 0;
    const amountToDelete = stats?.totalAmount || 0;

    if (countToDelete === 0) {
      return res.json({
        success: true,
        deletedCount: 0,
        deletedAmount: 0,
        message: `No sales records found matching criteria (${description}).`
      });
    }

    // Perform deletion
    const deleteResult = db.prepare(`DELETE FROM bills WHERE ${condition}`).run(...params);

    // Broadcast WS update so UI auto-refreshes on all terminals
    const broadcast = req.app.get('broadcast');
    if (broadcast) {
      broadcast({
        type: 'BILLS_HISTORY_DELETED',
        data: {
          deletedCount: deleteResult.changes,
          mode,
          timestamp: new Date().toISOString()
        }
      });
    }

    res.json({
      success: true,
      deletedCount: deleteResult.changes,
      deletedAmount: amountToDelete,
      message: `Successfully deleted ${deleteResult.changes} bill${deleteResult.changes > 1 ? 's' : ''} (${description}).`
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/bills/:id (Owner only: delete a single bill by ID or bill_number)
router.delete('/:id', authenticateToken, requireOwner, (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const bill = db.prepare('SELECT id, bill_number, total FROM bills WHERE id = ? OR bill_number = ?').get(id, id) as any;
    if (!bill) {
      return res.status(404).json({ error: 'Bill record not found.' });
    }

    db.prepare('DELETE FROM bills WHERE id = ?').run(bill.id);

    // Broadcast WS update
    const broadcast = req.app.get('broadcast');
    if (broadcast) {
      broadcast({
        type: 'BILL_DELETED',
        data: { id: bill.id, bill_number: bill.bill_number }
      });
    }

    res.json({
      success: true,
      id: bill.id,
      bill_number: bill.bill_number,
      message: `Bill #${bill.bill_number} has been deleted.`
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
