import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { escapeHtml } from './sanitize';
import { Sale, StoreInfo, Customer, CustomerTransaction, CustomerWithdrawal, Product, QuotationData } from '../types';

export const generateSaleInvoicePDF = (sale: Sale, storeInfo: StoreInfo) => {
  const doc = new jsPDF();

  const invType = sale.invoiceType || 'FACTURA_B';
  let letter = 'B';
  let codeNum = 'COD. 006';
  let title = 'FACTURA';

  if (invType === 'FACTURA_A') {
    letter = 'A';
    codeNum = 'COD. 001';
    title = 'FACTURA';
  } else if (invType === 'FACTURA_C') {
    letter = 'C';
    codeNum = 'COD. 011';
    title = 'FACTURA';
  } else if (invType === 'TICKET_X') {
    letter = 'X';
    codeNum = 'COD. 090';
    title = 'COMPROBANTE NO FISCAL';
  } else if (invType === 'REMITO') {
    letter = 'R';
    codeNum = 'COD. 091';
    title = 'REMITO DE ENTREGA';
  }

  // AFIP Top Letter Box in Header
  doc.setLineWidth(0.8);
  doc.setDrawColor(15, 23, 42);
  doc.rect(98, 10, 15, 15); // Letter Box
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(letter, 105.5, 21, { align: 'center' });

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(codeNum, 105.5, 28.5, { align: 'center' });

  // Left Column - EMISOR
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text((storeInfo.name || 'COMERCIAL CENTRAL PRO').toUpperCase(), 14, 18);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Razón Social: ${storeInfo.name || 'Comercial Central Pro'}`, 14, 25);
  doc.text(`Domicilio Comercial: ${storeInfo.address || 'Av. San Martín 1450, Ciudad'}`, 14, 30);
  doc.text(`Condición IVA: ${storeInfo.taxCondition || 'Responsable Inscripto'}`, 14, 35);
  doc.text(`Teléfono: ${storeInfo.phone || '011 4589-2310'}`, 14, 40);

  // Vertical Divider under Letter Box
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.5);
  doc.line(105.5, 30, 105.5, 45);

  // Right Column - COMPROBANTE
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(title, 115, 18);

  const prefixStr = (storeInfo.invoicePrefix || '0001').padStart(4, '0');
  const compNoClean = sale.invoiceNumber ? sale.invoiceNumber.replace(/^FC-/, '') : `${prefixStr}-00001066`;
  const formattedCompNo = compNoClean.includes('-') ? compNoClean : `${prefixStr}-${compNoClean.padStart(8, '0')}`;

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Punto de Venta: ${prefixStr}   Comp. Nro: ${formattedCompNo}`, 115, 25);
  doc.text(`Fecha de Emisión: ${new Date(sale.date).toLocaleDateString('es-AR')}`, 115, 30);
  doc.text(`CUIT Emisor: ${storeInfo.cuit || '30-71234567-8'}`, 115, 35);
  doc.text(`Ingresos Brutos: ${storeInfo.cuit || '30-71234567-8'}`, 115, 40);

  // Horizontal Double Line Divider
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(1.2);
  doc.line(14, 46, 196, 46);

  // CLIENT BLOCK BOX
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.8);
  doc.rect(14, 49, 182, 24, 'F');
  doc.rect(14, 49, 182, 24, 'S');

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`CUIT / DNI Cliente: ${sale.customerCuitDni || '20-00000000-0'}`, 18, 55);
  doc.text(`Nombre / Razón Social: ${sale.customerName || 'Consumidor Final'}`, 18, 61);
  doc.text(`Condición IVA Cliente: ${sale.customerTaxCondition || 'Consumidor Final / General'}`, 18, 67);

  doc.text(`Condición de Venta: ${formatPaymentMethod(sale.paymentMethod)}`, 115, 55);
  doc.text(`Fecha Vencimiento: ${new Date(sale.date).toLocaleDateString('es-AR')}`, 115, 61);

  // Calculate Table Items
  const isFacturaA = invType === 'FACTURA_A';

  const tableData = sale.items.map(item => {
    const unitP = isFacturaA ? (item.unitPrice / 1.21) : item.unitPrice;
    const subt = isFacturaA ? (item.subtotal / 1.21) : item.subtotal;
    return [
      item.code || '779888999001',
      item.productName,
      item.quantity.toString(),
      item.unit || 'un',
      `$${unitP.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      isFacturaA ? '21%' : '0%',
      `$${subt.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    ];
  });

  autoTable(doc, {
    startY: 77,
    head: isFacturaA 
      ? [['Código', 'Producto / Descripción', 'Cant.', 'U.M.', 'Precio Neto', 'IVA', 'Subtotal Neto']]
      : [['Código', 'Producto / Descripción', 'Cant.', 'U.M.', 'Precio Unit.', 'Desc.', 'Subtotal']],
    body: tableData,
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    styles: { fontSize: 8.5, cellPadding: 3.5, textColor: [51, 65, 85] },
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 60 },
      2: { cellWidth: 12, halign: 'center' },
      3: { cellWidth: 12, halign: 'center' },
      4: { cellWidth: 32, halign: 'right' },
      5: { cellWidth: 12, halign: 'center' },
      6: { cellWidth: 28, halign: 'right' }
    }
  });

  const finalY = (doc as any).lastAutoTable.finalY + 8;

  // Totals Summary Box (Right Aligned Card)
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(106, finalY, 90, isFacturaA ? 40 : 32, 3, 3, 'F');

  if (isFacturaA) {
    const netoGravado = Math.round((sale.totalAmount / 1.21) * 100) / 100;
    const totalIva = Math.round((sale.totalAmount - netoGravado) * 100) / 100;

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(`Subtotal Neto Gravado:`, 110, finalY + 8);
    doc.text(`$${netoGravado.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`, 192, finalY + 8, { align: 'right' });

    doc.text(`IVA (21.00%):`, 110, finalY + 16);
    doc.text(`$${totalIva.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`, 192, finalY + 16, { align: 'right' });

    if (sale.discount > 0) {
      doc.text(`Descuento Aplicado:`, 110, finalY + 24);
      doc.text(`-$${sale.discount.toLocaleString('es-AR')}`, 192, finalY + 24, { align: 'right' });
    }

    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`TOTAL FACTURADO:`, 110, finalY + 34);
    doc.text(`$${sale.totalAmount.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`, 192, finalY + 34, { align: 'right' });
  } else {
    let currentY = finalY + 9;
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(`Subtotal:`, 110, currentY);
    doc.text(`$${sale.subtotal.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`, 192, currentY, { align: 'right' });

    if (sale.discount > 0) {
      currentY += 6;
      doc.text(`Descuento:`, 110, currentY);
      doc.text(`-$${sale.discount.toLocaleString('es-AR')}`, 192, currentY, { align: 'right' });
    }

    if (sale.surcharge && sale.surcharge > 0) {
      currentY += 6;
      doc.text(`Recargo Tarjeta:`, 110, currentY);
      doc.text(`+$${sale.surcharge.toLocaleString('es-AR')}`, 192, currentY, { align: 'right' });
    }

    currentY += 10;
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`TOTAL:`, 110, currentY);
    doc.text(`$${sale.totalAmount.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`, 192, currentY, { align: 'right' });
  }

  // Footer: Solo mostrar CAE si fue emitido realmente por un servicio fiscal AFIP
  const footerY = 250;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.5);
  doc.line(14, footerY - 5, 196, footerY - 5);

  if (sale.cae && sale.caeDueDate) {
    doc.setFillColor(241, 245, 249);
    doc.rect(14, footerY, 25, 25, 'F');
    doc.rect(14, footerY, 25, 25, 'S');
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('AFIP QR', 26.5, footerY + 13, { align: 'center' });

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`CAE N°: ${sale.cae}`, 45, footerY + 8);
    doc.text(`Fecha de Vencimiento de CAE: ${sale.caeDueDate}`, 45, footerY + 15);

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(100, 116, 139);
    doc.text('Comprobante Autorizado por AFIP - Ley de Facturación Electrónica N° 27.440', 45, footerY + 22);
  } else {
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(180, 83, 9);
    doc.text('DOCUMENTO INTERNO — COMPROBANTE NO VÁLIDO COMO FACTURA FISCAL', 105, footerY + 8, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(100, 116, 139);
    doc.text('Sin CAE asignado. Para facturación electrónica oficial habilite el backend AFIP WSFE.', 105, footerY + 15, { align: 'center' });
  }
  doc.text(storeInfo.receiptHeaderMessage || '¡Gracias por su compra! Conserve este comprobante.', 105, 282, { align: 'center' });

  const cleanFilename = `${title}_${formattedCompNo.replace(/\s+/g, '_')}.pdf`;
  doc.save(cleanFilename);
};

export const generateThermalTicketPDF = (sale: Sale, storeInfo: StoreInfo) => {
  // Thermal Ticket PDF (80mm width = ~80pt, high height)
  const doc = new jsPDF({
    unit: 'mm',
    format: [80, 200]
  });

  let y = 8;

  // Center Header
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(storeInfo.name.toUpperCase(), 40, y, { align: 'center' });
  y += 5;

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(`CUIT: ${storeInfo.cuit}`, 40, y, { align: 'center' });
  y += 4;
  doc.text(storeInfo.address, 40, y, { align: 'center' });
  y += 4;
  doc.text(`Tel: ${storeInfo.phone}`, 40, y, { align: 'center' });
  y += 6;

  doc.setDrawColor(0, 0, 0);
  doc.line(5, y, 75, y);
  y += 5;

  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(`TICKET COMPROBANTE N°:`, 40, y, { align: 'center' });
  y += 4;
  doc.text(sale.invoiceNumber, 40, y, { align: 'center' });
  y += 5;

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Fecha: ${new Date(sale.date).toLocaleString('es-AR')}`, 5, y);
  y += 4;
  doc.text(`Cliente: ${sale.customerName || 'Consumidor Final'}`, 5, y);
  y += 4;
  doc.text(`Pago: ${formatPaymentMethod(sale.paymentMethod)}`, 5, y);
  y += 5;

  doc.line(5, y, 75, y);
  y += 5;

  // Items
  sale.items.forEach(item => {
    doc.setFont('helvetica', 'bold');
    doc.text(item.productName.slice(0, 28), 5, y);
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.text(`${item.quantity} ${item.unit || ''} x $${item.unitPrice.toLocaleString('es-AR')}`, 5, y);
    doc.text(`$${item.subtotal.toLocaleString('es-AR')}`, 75, y, { align: 'right' });
    y += 4.5;
  });

  doc.line(5, y, 75, y);
  y += 5;

  // Totals
  doc.setFontSize(8);
  if (sale.discount > 0) {
    doc.text(`Subtotal: $${sale.subtotal.toLocaleString('es-AR')}`, 75, y, { align: 'right' });
    y += 4;
    doc.text(`Descuento: -$${sale.discount.toLocaleString('es-AR')}`, 75, y, { align: 'right' });
    y += 4;
  }
  if (sale.surcharge && sale.surcharge > 0) {
    doc.text(`Recargo (${sale.cardBankName || 'Tarjeta'}): +$${sale.surcharge.toLocaleString('es-AR')}`, 75, y, { align: 'right' });
    y += 4;
  }

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL: $${sale.totalAmount.toLocaleString('es-AR')}`, 75, y, { align: 'right' });
  y += 8;

  doc.setFontSize(7);
  doc.setFont('helvetica', 'italic');
  doc.text(storeInfo.receiptHeaderMessage || '¡Gracias por su compra!', 40, y, { align: 'center' });

  doc.save(`Ticket_Termico_${sale.invoiceNumber}.pdf`);
};

export const printThermalTicketDirect = (sale: Sale, storeInfo: StoreInfo) => {
  const printWin = window.open('', '_blank');
  if (!printWin) return;

  const itemsHtml = sale.items.map(item => `
    <tr>
      <td style="text-align: left; padding: 2px 0;">${escapeHtml(item.productName)}</td>
      <td style="text-align: center; padding: 2px 0;">${item.quantity}</td>
      <td style="text-align: right; padding: 2px 0;">$${item.unitPrice.toLocaleString('es-AR')}</td>
      <td style="text-align: right; padding: 2px 0; font-weight: bold;">$${item.subtotal.toLocaleString('es-AR')}</td>
    </tr>
  `).join('');

  printWin.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Ticket ${escapeHtml(sale.invoiceNumber)}</title>
        <style>
          @page { size: 80mm auto; margin: 0; }
          body { font-family: 'Courier New', Courier, monospace; width: 72mm; margin: 0 auto; padding: 4mm 0; font-size: 11px; color: #000; }
          .text-center { text-align: center; }
          .text-right { text-align: right; }
          .bold { font-weight: bold; }
          .divider { border-top: 1px dashed #000; margin: 6px 0; }
          table { width: 100%; border-collapse: collapse; font-size: 10px; }
        </style>
      </head>
      <body>
        <div class="text-center bold" style="font-size: 14px;">${escapeHtml((storeInfo.name || '').toUpperCase())}</div>
        <div class="text-center" style="font-size: 10px;">CUIT: ${escapeHtml(storeInfo.cuit || '')}</div>
        <div class="text-center" style="font-size: 10px;">${escapeHtml(storeInfo.address || '')}</div>
        <div class="text-center" style="font-size: 10px;">Tel: ${escapeHtml(storeInfo.phone || '')}</div>
        <div class="divider"></div>
        <div class="text-center bold">TICKET COMPROBANTE N° ${escapeHtml(sale.invoiceNumber)}</div>
        <div style="font-size: 10px; margin-top: 3px;">Fecha: ${escapeHtml(new Date(sale.date).toLocaleString('es-AR'))}</div>
        <div style="font-size: 10px;">Cliente: ${escapeHtml(sale.customerName || 'Consumidor Final')}</div>
        <div style="font-size: 10px;">Forma de Pago: ${escapeHtml(formatPaymentMethod(sale.paymentMethod))}</div>
        <div class="divider"></div>
        <table>
          <thead>
            <tr style="border-bottom: 1px solid #000;">
              <th style="text-align: left;">Item</th>
              <th style="text-align: center;">Cant</th>
              <th style="text-align: right;">P.Unit</th>
              <th style="text-align: right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
        </table>
        <div class="divider"></div>
        ${sale.discount > 0 ? `<div class="text-right">Subtotal: $${sale.subtotal.toLocaleString('es-AR')}</div><div class="text-right">Descuento: -$${sale.discount.toLocaleString('es-AR')}</div>` : ''}
        ${sale.surcharge && sale.surcharge > 0 ? `<div class="text-right">Recargo: +$${sale.surcharge.toLocaleString('es-AR')}</div>` : ''}
        <div class="text-right bold" style="font-size: 14px; margin-top: 4px;">TOTAL: $${sale.totalAmount.toLocaleString('es-AR')}</div>
        <div class="divider"></div>
        <div class="text-center" style="font-size: 9px; margin-top: 8px;">${storeInfo.receiptHeaderMessage || '¡Gracias por su compra!'}</div>
        <script>
          window.onload = function() {
            window.print();
            setTimeout(function() { window.close(); }, 500);
          };
        </script>
      </body>
    </html>
  `);
  printWin.document.close();
};



export const generateCustomerAccountStatementPDF = (
  customer: Customer,
  transactions: CustomerTransaction[],
  storeInfo: StoreInfo
) => {
  const doc = new jsPDF();
  const dateStr = new Date().toLocaleDateString('es-AR');

  // AFIP Top Letter Box in Header
  doc.setLineWidth(0.5);
  doc.rect(98, 10, 14, 14); // Letter Box
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('CC', 105, 19, { align: 'center' });

  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.text('CTA. CTE.', 105, 27, { align: 'center' });

  // Left Column - EMISOR
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(storeInfo.name.toUpperCase(), 14, 18);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Razón Social: ${storeInfo.name}`, 14, 25);
  doc.text(`Domicilio Comercial: ${storeInfo.address || 'Av. Corrientes 1234'}`, 14, 30);
  doc.text(`Condición IVA: ${storeInfo.taxCondition || 'Responsable Inscripto'}`, 14, 35);
  doc.text(`Teléfono: ${storeInfo.phone || '011-4567-8900'}`, 14, 40);

  // Vertical Divider
  doc.setDrawColor(203, 213, 225);
  doc.line(105, 29, 105, 45);

  // Right Column - COMPROBANTE
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('RESUMEN DE CUENTA CORRIENTE', 115, 18);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Punto de Venta: 0001   Comp. Nro: CC-${customer.id.replace(/^cust-/, '').padStart(8, '0')}`, 115, 25);
  doc.text(`Fecha de Emisión: ${dateStr}`, 115, 30);
  doc.text(`CUIT Emisor: ${storeInfo.cuit || '30-71234567-8'}`, 115, 35);
  doc.text(`Ingresos Brutos: ${storeInfo.cuit || 'Exento / CUIT'}`, 115, 40);

  // Horizontal Line Divider
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.8);
  doc.line(14, 46, 196, 46);

  // CLIENT BLOCK BOX
  doc.setFillColor(248, 250, 252);
  doc.rect(14, 49, 182, 22, 'F');
  doc.rect(14, 49, 182, 22, 'S');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`CUIT / DNI Cliente: ${customer.dniCuit || 'Sin registrar'}`, 18, 55);
  doc.text(`Nombre / Razón Social: ${customer.name}`, 18, 61);
  doc.text(`Teléfono / Email: ${customer.phone || '-'} / ${customer.email || '-'}`, 18, 67);

  doc.text(`Condición de Venta: Cuenta Corriente`, 115, 55);
  doc.text(`Estado Cuenta: ${customer.currentBalance > 0 ? 'Con Saldo Pendiente' : 'Al Día (Sin Deuda)'}`, 115, 61);
  doc.text(`Observaciones: Detalle Completo de Movimientos Cta Cte`, 115, 67);

  // Table Data
  const tableData = transactions.map(t => [
    new Date(t.date).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    t.description,
    t.type === 'sale' ? 'Venta Cta Cte' : (t.type === 'payment' ? 'Pago / Entrega' : (t.type === 'withdrawal_billing' ? 'Retiro / Remito' : (t.type === 'charge' ? 'Cargo / Retiro' : 'Ajuste Manual'))),
    t.type === 'payment' ? `-$${t.amount.toLocaleString('es-AR')}` : `+$${t.amount.toLocaleString('es-AR')}`,
    `$${t.balanceAfter.toLocaleString('es-AR')}`
  ]);

  autoTable(doc, {
    startY: 76,
    head: [['Fecha', 'Concepto & Artículos Retirados', 'Tipo Movimiento', 'Monto ($)', 'Saldo Deudor']],
    body: tableData,
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    styles: { fontSize: 8.5, cellPadding: 3.5 },
    columnStyles: {
      0: { cellWidth: 32 },
      1: { cellWidth: 70 },
      2: { cellWidth: 30 },
      3: { cellWidth: 25, halign: 'right' },
      4: { cellWidth: 25, halign: 'right' }
    }
  });

  const finalY = (doc as any).lastAutoTable.finalY || 140;

  // Summary Card on bottom right
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(115, finalY + 6, 81, 22, 2, 2, 'F');

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text('Subtotal Deuda:', 120, finalY + 14);

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('SALDO DEUDOR TOTAL:', 120, finalY + 22);

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(customer.currentBalance > 0 ? 185 : 16, customer.currentBalance > 0 ? 28 : 185, customer.currentBalance > 0 ? 28 : 129);
  doc.text(`$${customer.currentBalance.toLocaleString('es-AR')}`, 190, finalY + 22, { align: 'right' });

  doc.save(`Resumen_CtaCte_${customer.name.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`);
};

export const generateCustomerPaymentReceiptPDF = (
  transaction: { receiptNumber?: string; amount: number; description: string; date: string; paymentMethod?: string; balanceAfter?: number; isPartial?: boolean },
  customer: Customer,
  storeInfo: StoreInfo
) => {
  const doc = new jsPDF();
  const dateStr = new Date(transaction.date).toLocaleDateString('es-AR');
  const receiptNo = transaction.receiptNumber || `REC-${Date.now().toString().slice(-6)}`;

  // AFIP Top Letter Box in Header
  doc.setLineWidth(0.5);
  doc.rect(98, 10, 14, 14); // Letter Box
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('X', 105, 20, { align: 'center' });

  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.text('RECIBO', 105, 27, { align: 'center' });

  // Left Column - EMISOR
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(storeInfo.name.toUpperCase(), 14, 18);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Razón Social: ${storeInfo.name}`, 14, 25);
  doc.text(`Domicilio Comercial: ${storeInfo.address || 'Av. Corrientes 1234'}`, 14, 30);
  doc.text(`Condición IVA: ${storeInfo.taxCondition || 'Responsable Inscripto'}`, 14, 35);
  doc.text(`Teléfono: ${storeInfo.phone || '011-4567-8900'}`, 14, 40);

  // Vertical Divider
  doc.setDrawColor(203, 213, 225);
  doc.line(105, 29, 105, 45);

  // Right Column - COMPROBANTE
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('RECIBO DE COBRANZA', 115, 18);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Punto de Venta: 0001   Comp. Nro: ${receiptNo}`, 115, 25);
  doc.text(`Fecha de Emisión: ${dateStr}`, 115, 30);
  doc.text(`CUIT Emisor: ${storeInfo.cuit || '30-71234567-8'}`, 115, 35);
  doc.text(`Ingresos Brutos: ${storeInfo.cuit || 'Exento / CUIT'}`, 115, 40);

  // Horizontal Line Divider
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.8);
  doc.line(14, 46, 196, 46);

  // CLIENT BLOCK BOX
  doc.setFillColor(248, 250, 252);
  doc.rect(14, 49, 182, 22, 'F');
  doc.rect(14, 49, 182, 22, 'S');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`CUIT / DNI Cliente: ${customer.dniCuit || 'Sin registrar'}`, 18, 55);
  doc.text(`Nombre / Razón Social: ${customer.name}`, 18, 61);
  doc.text(`Condición IVA Cliente: Consumidor Final / General`, 18, 67);

  doc.text(`Condición de Venta: ${formatPaymentMethod(transaction.paymentMethod || 'cash')}`, 115, 55);
  doc.text(`Fecha Vencimiento: ${dateStr}`, 115, 61);
  doc.text(`Observaciones: ${transaction.description || 'Recibo de Cobranza Cta Cte'}`, 115, 67);

  // Table Data
  const isPartial = transaction.balanceAfter !== undefined && transaction.balanceAfter > 0;
  const paymentConcept = isPartial
    ? `Entrega / Pago Parcial a Cuenta (${customer.name})`
    : `Cancelación Total de Saldo (${customer.name})`;

  const tableData = [
    [
      'REC-01',
      paymentConcept,
      '1',
      'un',
      `$${transaction.amount.toLocaleString('es-AR')}`,
      '0%',
      `$${transaction.amount.toLocaleString('es-AR')}`
    ]
  ];

  autoTable(doc, {
    startY: 76,
    head: [['Código', 'Producto / Descripción', 'Cant.', 'U.M.', 'Precio Unit.', 'Desc.', 'Subtotal']],
    body: tableData,
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    styles: { fontSize: 8.5, cellPadding: 3.5 }
  });

  const finalY = (doc as any).lastAutoTable.finalY || 100;

  // Summary Card on bottom right
  const boxHeight = transaction.balanceAfter !== undefined ? 32 : 22;
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(105, finalY + 6, 91, boxHeight, 2, 2, 'F');

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text('Monto Entregado / Pagado:', 110, finalY + 14);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(16, 185, 129);
  doc.text(`+$${transaction.amount.toLocaleString('es-AR')}`, 190, finalY + 14, { align: 'right' });

  if (transaction.balanceAfter !== undefined) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(transaction.balanceAfter > 0 ? 220 : 16, transaction.balanceAfter > 0 ? 38 : 185, transaction.balanceAfter > 0 ? 38 : 129);
    doc.text(
      transaction.balanceAfter > 0 ? 'Saldo Restante Pendiente:' : 'Saldo Deuda Actual:',
      110,
      finalY + 22
    );
    doc.text(
      transaction.balanceAfter > 0 ? `$${transaction.balanceAfter.toLocaleString('es-AR')}` : 'AL DÍA ($0)',
      190,
      finalY + 22,
      { align: 'right' }
    );

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(
      transaction.balanceAfter > 0 ? '* Pago parcial: El cliente abonó una parte y resta el saldo indicado.' : '* Cancelación completa de deuda.',
      110,
      finalY + 30
    );
  }

  doc.save(`Recibo_Cobro_${customer.name.replace(/\s+/g, '_')}_${receiptNo}.pdf`);
};

export const generateWithdrawalReceiptPDF = (withdrawal: CustomerWithdrawal, storeInfo: StoreInfo) => {
  const doc = new jsPDF();

  doc.setFillColor(16, 185, 129); // emerald-600
  doc.rect(0, 0, 210, 35, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(storeInfo.name.toUpperCase(), 14, 18);
  doc.setFontSize(11);
  doc.text('REMITO DE RETIRO DE MERCADERÍA', 14, 27);

  doc.setFontSize(12);
  doc.text(`N°: ${withdrawal.withdrawalNumber}`, 140, 18);
  doc.setFontSize(9);
  doc.text(`Fecha: ${new Date(withdrawal.date).toLocaleString('es-AR')}`, 140, 27);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(`Cliente: ${withdrawal.customerName}`, 14, 46);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`Estado: ${withdrawal.status === 'pending' ? 'PENDIENTE DE FACTURAR' : 'FACTURADO'}`, 14, 53);
  if (withdrawal.notes) {
    doc.text(`Notas: ${withdrawal.notes}`, 14, 59);
  }

  const tableData = withdrawal.items.map(item => [
    item.productCode || '-',
    item.productName,
    item.quantity,
    `$${item.unitPrice.toLocaleString('es-AR')}`,
    `$${item.totalPrice.toLocaleString('es-AR')}`
  ]);

  autoTable(doc, {
    startY: withdrawal.notes ? 65 : 60,
    head: [['Código', 'Producto Retirado', 'Cantidad', 'Valor Unit. (Estimado)', 'Total']],
    body: tableData,
    headStyles: { fillColor: [16, 185, 129], textColor: [255, 255, 255], fontStyle: 'bold' },
    styles: { fontSize: 9.5, cellPadding: 3.5 }
  });

  const finalY = (doc as any).lastAutoTable.finalY + 15;

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total Retirado: $${withdrawal.totalAmount.toLocaleString('es-AR')}`, 140, finalY);

  // Signature Block
  doc.setDrawColor(148, 163, 184);
  doc.line(20, finalY + 40, 80, finalY + 40);
  doc.line(130, finalY + 40, 190, finalY + 40);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('Firma y Aclaración Cliente', 50, finalY + 46, { align: 'center' });
  doc.text('Entregado por / Firma Comercio', 160, finalY + 46, { align: 'center' });

  doc.save(`RemitoRetiro_${withdrawal.withdrawalNumber}.pdf`);
};

export const generateMonthlyReportPDF = (
  monthLabel: string,
  year: number,
  sales: Sale[],
  products: Product[],
  storeInfo: StoreInfo
) => {
  const doc = new jsPDF();

  doc.setFillColor(79, 70, 229); // indigo-600
  doc.rect(0, 0, 210, 35, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(storeInfo.name.toUpperCase(), 14, 18);
  doc.setFontSize(11);
  doc.text(`REPORTES MENSUALES Y RENDIMIENTO - ${monthLabel.toUpperCase()} ${year}`, 14, 27);

  const completedSales = sales.filter(s => s.status === 'completed');
  const totalRevenue = completedSales.reduce((sum, s) => sum + s.totalAmount, 0);

  let totalCost = 0;
  const productSalesMap = new Map<string, { name: string; qty: number; revenue: number }>();

  completedSales.forEach(s => {
    s.items.forEach(item => {
      totalCost += (item.costPrice || 0) * item.quantity;
      const current = productSalesMap.get(item.productId) || { name: item.productName, qty: 0, revenue: 0 };
      current.qty += item.quantity;
      current.revenue += item.subtotal;
      productSalesMap.set(item.productId, current);
    });
  });

  const grossProfit = totalRevenue - totalCost;

  // KPI boxes
  doc.setFillColor(243, 244, 246);
  doc.roundedRect(14, 45, 55, 25, 2, 2, 'F');
  doc.roundedRect(77, 45, 55, 25, 2, 2, 'F');
  doc.roundedRect(140, 45, 56, 25, 2, 2, 'F');

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('Ventas Totales', 18, 52);
  doc.text('Costo Mercadería', 81, 52);
  doc.text('Ganancia Bruta Est.', 144, 52);

  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`$${totalRevenue.toLocaleString('es-AR')}`, 18, 62);
  doc.text(`$${totalCost.toLocaleString('es-AR')}`, 81, 62);
  doc.setTextColor(16, 185, 129);
  doc.text(`$${grossProfit.toLocaleString('es-AR')}`, 144, 62);

  // Top Products Table
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('RENDIMIENTO POR PRODUCTO (TOP VENTAS)', 14, 80);

  const sortedProducts = Array.from(productSalesMap.values()).sort((a, b) => b.revenue - a.revenue);
  const tableData = sortedProducts.map(p => [
    p.name,
    p.qty,
    `$${p.revenue.toLocaleString('es-AR')}`,
    totalRevenue > 0 ? `${((p.revenue / totalRevenue) * 100).toFixed(1)}%` : '0%'
  ]);

  autoTable(doc, {
    startY: 85,
    head: [['Producto', 'Cant. Vendida', 'Ingresos Generados', '% del Total']],
    body: tableData,
    headStyles: { fillColor: [79, 70, 229], textColor: [255, 255, 255], fontStyle: 'bold' }
  });

  doc.save(`Reporte_Mensual_${monthLabel}_${year}.pdf`);
};

export const generateQuotationPDF = (quote: QuotationData, storeInfo: StoreInfo) => {
  const doc = new jsPDF();
  const dateStr = quote.date ? new Date(quote.date).toLocaleDateString('es-AR') : new Date().toLocaleDateString('es-AR');
  const quoteNo = quote.quotationNumber || `${Math.floor(100000 + Math.random() * 900000)}`;

  let startY = 14;

  if (storeInfo.logoUrl) {
    try {
      doc.addImage(storeInfo.logoUrl, 'PNG', 14, 10, 26, 16);
      startY = 28;
    } catch (e) {
      // Fallback
    }
  }

  // Left Column - Store Header
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(storeInfo.name || 'COMERCIAL CENTRAL PRO', 14, startY);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Dir: ${storeInfo.address || 'Av. San Martín 1450, Ciudad'}`, 14, startY + 5);
  doc.text(`Teléfono: ${storeInfo.phone || '011 4589-2310'}`, 14, startY + 9);
  doc.text(`Email: ${storeInfo.email || 'ventas@comercialcentral.com'}`, 14, startY + 13);
  doc.text(`Condición: ${storeInfo.taxCondition || 'Responsable Inscripto'}`, 14, startY + 17);

  // Center Box - Letter X
  doc.setLineWidth(0.6);
  doc.setDrawColor(15, 23, 42);
  doc.rect(94, 10, 24, 20);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('X', 106, 21, { align: 'center' });
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Documento no', 106, 25, { align: 'center' });
  doc.text('válido como factura', 106, 28, { align: 'center' });

  // Right Column - Cotizacion Title & Number
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Cotizacion', 196, 18, { align: 'right' });

  doc.setFontSize(11);
  doc.text(`N° ${quoteNo}`, 196, 25, { align: 'right' });

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Fecha Comprobante: ${dateStr}`, 196, 31, { align: 'right' });

  // Divider Line
  doc.setLineWidth(0.8);
  doc.setDrawColor(15, 23, 42);
  doc.line(14, startY + 21, 196, startY + 21);

  const clientBoxY = startY + 24;

  // Customer & Seller Box
  doc.setLineWidth(0.6);
  doc.setDrawColor(15, 23, 42);
  doc.rect(14, clientBoxY, 182, 14);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`Cliente: ${(quote.customerName || 'CONSUMIDOR FINAL').toUpperCase()}`, 18, clientBoxY + 5);
  doc.text(`Vendedor: ${quote.sellerName || 'Mostrador'}`, 145, clientBoxY + 5);

  doc.setFont('helvetica', 'normal');
  doc.text(`Dirección: ${quote.customerAddress || 'A confirmar'}`, 18, clientBoxY + 10);

  // Items Table
  const tableData = quote.items.map(item => [
    item.code || '-',
    item.quantity.toFixed(2),
    item.description,
    `$${item.unitPrice.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    `${item.discountPercent || 0}%`,
    `$${item.totalPrice.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  ]);

  autoTable(doc, {
    startY: clientBoxY + 18,
    head: [['CÓDIGO', 'CANT.', 'DESCRIPCIÓN', 'PRECIO UNIT.', 'DESC.', 'PRECIO TOTAL']],
    body: tableData,
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 8,
      lineWidth: 0
    },
    bodyStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontSize: 8,
      cellPadding: 2.5,
      lineWidth: 0
    },
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 15, halign: 'center' },
      2: { cellWidth: 57 },
      3: { cellWidth: 35, halign: 'right' },
      4: { cellWidth: 15, halign: 'center' },
      5: { cellWidth: 34, halign: 'right' }
    },
    didDrawCell: (data) => {
      if (data.section === 'head') {
        doc.setLineWidth(0.6);
        doc.setDrawColor(15, 23, 42);
        // Draw top line of header
        doc.line(data.cell.x, data.cell.y, data.cell.x + data.cell.width, data.cell.y);
        // Draw bottom line of header
        doc.line(data.cell.x, data.cell.y + data.cell.height, data.cell.x + data.cell.width, data.cell.y + data.cell.height);
        // Draw left vertical line of header
        doc.line(data.cell.x, data.cell.y, data.cell.x, data.cell.y + data.cell.height);
        // Draw right vertical line if last column
        if (data.column.index === 5) {
          doc.line(data.cell.x + data.cell.width, data.cell.y, data.cell.x + data.cell.width, data.cell.y + data.cell.height);
        }
      }
    }
  });

  const finalY = (doc as any).lastAutoTable.finalY + 12;

  // Right Totals Box
  const totalsY = finalY;
  doc.setLineWidth(0.6);
  doc.setDrawColor(15, 23, 42);
  doc.rect(130, totalsY, 66, 34);

  const totalVal = quote.totalAmount;
  const discountVal = quote.discount || 0;
  const subtotalVal = quote.subtotal || (totalVal + discountVal);
  const netSubtotalVal = Math.round(((totalVal - discountVal) / 1.21) * 100) / 100;
  const vatVal = Math.round((totalVal - netSubtotalVal) * 100) / 100;

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);

  doc.text('Subtotal', 134, totalsY + 6);
  doc.text(`$ ${subtotalVal.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 192, totalsY + 6, { align: 'right' });

  doc.text('Descuento', 134, totalsY + 11);
  doc.text(`$ ${discountVal.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 192, totalsY + 11, { align: 'right' });

  doc.text('SubTotal Neto', 134, totalsY + 16);
  doc.text(`$ ${netSubtotalVal.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 192, totalsY + 16, { align: 'right' });

  doc.text('Iva (21%)', 134, totalsY + 21);
  doc.text(`$ ${vatVal.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 192, totalsY + 21, { align: 'right' });

  doc.setLineWidth(0.8);
  doc.line(130, totalsY + 24, 196, totalsY + 24);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Total Cotización:', 134, totalsY + 30);
  doc.text(`$ ${totalVal.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 192, totalsY + 30, { align: 'right' });

  // Details / Footer Notes on Left
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text('Detalles:', 14, totalsY + 20);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(quote.notes || 'Los precios incluyen IVA. La validez de esta cotización es de 7 días.', 14, totalsY + 25);

  // Signature Line on Right
  doc.setLineWidth(0.8);
  doc.setDrawColor(15, 23, 42);
  doc.line(145, totalsY + 54, 190, totalsY + 54);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  doc.text('Firma Autorizada', 167.5, totalsY + 58, { align: 'center' });

  doc.save(`Cotizacion_${quoteNo}.pdf`);
};

export const generateDebtDetailPDF = (
  customer: Customer,
  items: { code: string; description: string; quantity: number; unitPrice: number; discount: number; total: number; remitoNumber: string }[],
  storeInfo: StoreInfo
) => {
  const doc = new jsPDF();
  const dateStr = new Date().toLocaleDateString('es-AR');

  let startY = 14;

  if (storeInfo.logoUrl) {
    try {
      doc.addImage(storeInfo.logoUrl, 'PNG', 14, 10, 26, 16);
      startY = 28;
    } catch (e) {
      // Fallback
    }
  }

  // Left Store Header
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(storeInfo.name || 'Comercial Central Pro', 14, startY);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Dir: ${storeInfo.address || 'Av. San Martín 1450, Ciudad'}`, 14, startY + 5);
  doc.text(`Telefono: ${storeInfo.phone || '011 4589-2310'}`, 14, startY + 9);
  doc.text(`Email: ${storeInfo.email || 'ventas@comercialcentral.com'}`, 14, startY + 13);

  // Right Title & Date
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('DETALLE DE DEUDA', 196, startY, { align: 'right' });

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Fecha ${dateStr}`, 196, startY + 6, { align: 'right' });

  // Divider Line
  const divY = startY + 16;
  doc.setLineWidth(0.8);
  doc.setDrawColor(15, 23, 42);
  doc.line(14, divY, 196, divY);

  // Customer Block
  const clientY = divY + 6;
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  const custCodeName = `Cliente ${customer.id.replace(/^cust-/, '').padStart(8, '0')}-${customer.name.toUpperCase()}`;
  doc.text(custCodeName, 14, clientY);

  doc.setFont('helvetica', 'normal');
  doc.text(`Direccion ${customer.address || 'A confirmar'}`, 14, clientY + 5);
  doc.text(`Localidad ${customer.notes || 'Local'}`, 14, clientY + 10);
  doc.text(`Cuit ${customer.dniCuit || 'Sin registrar'}`, 14, clientY + 15);

  // Divider under Customer Box
  doc.setLineWidth(0.5);
  doc.setDrawColor(15, 23, 42);
  doc.line(14, clientY + 19, 196, clientY + 19);

  // Items Table
  const tableData = items.map(item => {
    const cleanRemito = item.remitoNumber
      ? item.remitoNumber.replace(/^FC-0001-0000/, '').replace(/^FC-0001-/, '').replace(/^FC-/, '')
      : '-';

    return [
      item.code || '-',
      item.description,
      item.quantity.toFixed(2),
      item.unitPrice.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      item.discount.toFixed(2),
      item.total.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      cleanRemito
    ];
  });

  const totalDebt = items.reduce((sum, i) => sum + i.total, 0);

  autoTable(doc, {
    startY: clientY + 22,
    head: [['Cod. Art', 'Descripción', 'Cantidad', 'Pre. Unit./Iva', 'Descu.', 'Total', 'Remito']],
    body: tableData,
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 8,
      lineWidth: 0
    },
    bodyStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontSize: 8,
      cellPadding: 3,
      lineWidth: 0
    },
    columnStyles: {
      0: { cellWidth: 28 },
      1: { cellWidth: 58 },
      2: { cellWidth: 16, halign: 'right' },
      3: { cellWidth: 22, halign: 'right' },
      4: { cellWidth: 14, halign: 'right' },
      5: { cellWidth: 22, halign: 'right' },
      6: { cellWidth: 22, halign: 'center' }
    },
    didDrawCell: (data) => {
      if (data.section === 'head') {
        doc.setLineWidth(0.6);
        doc.setDrawColor(15, 23, 42);
        // Top line
        doc.line(data.cell.x, data.cell.y, data.cell.x + data.cell.width, data.cell.y);
        // Bottom line
        doc.line(data.cell.x, data.cell.y + data.cell.height, data.cell.x + data.cell.width, data.cell.y + data.cell.height);
        // Left vertical line
        doc.line(data.cell.x, data.cell.y, data.cell.x, data.cell.y + data.cell.height);
        // Right vertical line if last column
        if (data.column.index === 6) {
          doc.line(data.cell.x + data.cell.width, data.cell.y, data.cell.x + data.cell.width, data.cell.y + data.cell.height);
        }
      }
    }
  });

  const finalY = (doc as any).lastAutoTable.finalY + 15;

  // Total Debt Line
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Total', 130, finalY);
  doc.setFontSize(11);
  doc.text(`$${totalDebt.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 196, finalY, { align: 'right' });

  // Bottom Center Footer Note
  const pageHeight = doc.internal.pageSize.getHeight();
  const footerY = Math.min(Math.max(finalY + 30, pageHeight - 25), pageHeight - 15);

  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('LOS PRECIOS ESTAN SUJETOS A ACTUALIZACION', 105, footerY, { align: 'center' });

  doc.save(`Detalle_Deuda_${customer.name.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`);
};

const formatPaymentMethod = (method: string) => {
  switch (method) {
    case 'cash': return 'Efectivo';
    case 'card': return 'Tarjeta';
    case 'transfer': return 'Transferencia';
    case 'cheque': return 'Cheque';
    case 'current_account': return 'Cuenta Corriente';
    default: return method;
  }
};
