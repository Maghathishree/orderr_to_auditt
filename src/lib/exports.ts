import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { CompanySettings, Invoice } from '../types/app.ts';

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildCsvString(headers: string[], rows: Array<Array<unknown>>): string {
  return [
    headers.map((h) => `"${String(h ?? '').replace(/"/g, '""')}"`).join(','),
    ...rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')),
  ].join('\n');
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<unknown>>) {
  const csvContent = buildCsvString(headers, rows);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, filename);
}

export function downloadTablePdf(
  filename: string,
  title: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<unknown>>
) {
  const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait' });
  doc.setFontSize(15);
  doc.text(title, 14, 18);
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(subtitle || `Generated: ${new Date().toLocaleString()}`, 14, 24);
  doc.setTextColor(0);

  autoTable(doc, {
    startY: 30,
    head: [headers],
    body: rows.map((r) => r.map((v) => String(v ?? ''))),
    theme: 'grid',
    styles: { fontSize: 8 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  doc.save(filename);
}

export function downloadGstInvoicePdf(invoice: Invoice, settings?: CompanySettings) {
  const doc = new jsPDF();
  doc.setFontSize(16);
  doc.text('TAX INVOICE', 14, 18);

  doc.setFontSize(10);
  if (settings) {
    doc.text(settings.companyName, 14, 25);
    doc.setFontSize(8.5);
    doc.text(`GSTIN: ${settings.gstin} · State: ${settings.stateName} (${settings.stateCode})`, 14, 30);
    doc.text(settings.address, 14, 35);
  }

  doc.setFontSize(9.5);
  const metaY = settings ? 44 : 28;
  doc.text(`Invoice No: ${invoice.invoiceNo}`, 14, metaY);
  doc.text(`Date: ${new Date(invoice.issuedAt).toLocaleDateString()} · Due: ${invoice.dueDate}`, 14, metaY + 5);
  doc.text(`Order Ref: ${invoice.orderNo}`, 14, metaY + 10);
  doc.text(
    `Billed To: ${invoice.customerName} (GSTIN: ${invoice.customerGstin || 'Unregistered'})`,
    14,
    metaY + 15
  );
  doc.text(
    `Place of Supply: ${invoice.placeOfSupplyState} (${invoice.placeOfSupplyCode}) · ${
      invoice.isInterState ? 'IGST' : 'CGST + SGST'
    }`,
    14,
    metaY + 20
  );

  const body = (invoice.lines ?? []).map((item, idx) => [
    idx + 1,
    item.itemName,
    item.hsnCode || '21069099',
    item.qtyPackets,
    `INR ${(item.unitPricePaisa / 100).toFixed(2)}`,
    `INR ${(item.taxableValuePaisa / 100).toFixed(2)}`,
    invoice.isInterState
      ? `IGST ${(item.igstPaisa / 100).toFixed(2)}`
      : `${(item.cgstPaisa / 100).toFixed(2)} + ${(item.sgstPaisa / 100).toFixed(2)}`,
    `INR ${(item.totalPaisa / 100).toFixed(2)}`,
  ]);

  autoTable(doc, {
    startY: metaY + 26,
    head: [['#', 'Item Name', 'HSN', 'Pkts', 'Rate', 'Taxable', 'GST', 'Total']],
    body,
    theme: 'grid',
    styles: { fontSize: 8 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 110) + 10;
  doc.setFontSize(10);
  doc.text(`Taxable Value: INR ${(invoice.taxableValuePaisa / 100).toFixed(2)}`, 14, finalY);
  if (invoice.isInterState) {
    doc.text(`IGST: INR ${(invoice.igstPaisa / 100).toFixed(2)}`, 14, finalY + 6);
  } else {
    doc.text(
      `CGST: INR ${(invoice.cgstPaisa / 100).toFixed(2)} · SGST: INR ${(invoice.sgstPaisa / 100).toFixed(2)}`,
      14,
      finalY + 6
    );
  }
  doc.setFontSize(11);
  doc.text(`Grand Total: INR ${(invoice.totalAmountPaisa / 100).toFixed(2)}`, 14, finalY + 13);

  doc.save(`Invoice-${invoice.invoiceNo.replace(/\//g, '-')}.pdf`);
}

export function downloadExcelSheet(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: Array<Array<unknown>>
) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename);
}

export async function downloadAllReportsBundleZip(
  sheets: Array<{ name: string; headers: string[]; rows: Array<Array<unknown>> }>
) {
  const zip = new JSZip();
  const wb = XLSX.utils.book_new();

  for (const sheet of sheets) {
    const csv = buildCsvString(sheet.headers, sheet.rows);
    zip.file(`${sheet.name}.csv`, csv);
    const ws = XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows]);
    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
  }

  const xlsxBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  zip.file('All_Reports.xlsx', xlsxBuffer);

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, `Order-to-Audit-Reports-${new Date().toISOString().slice(0, 10)}.zip`);
}
