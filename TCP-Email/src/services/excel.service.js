const ExcelJS = require("exceljs");

function pad(n) { return String(n).padStart(2, "0"); }

function getFileName() {
  const d = new Date();
  return `TCP_Records_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.xlsx`;
}

async function generateExcelBuffer(records) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "TCP Monitor";
  wb.created = new Date();

  const ws = wb.addWorksheet("TCP Records");

  ws.columns = [
    { header: "ID",          key: "id",          width: 12 },
    { header: "Received At", key: "received_at", width: 22 },
    { header: "Message",     key: "message",     width: 60 },
    { header: "Barcode",     key: "barcode",     width: 40 },
  ];

  // Style header row
  ws.getRow(1).eachCell((cell) => {
    cell.fill   = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E40AF" } };
    cell.font   = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.border = {
      top: { style: "thin" }, bottom: { style: "thin" },
      left: { style: "thin" }, right: { style: "thin" },
    };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  });

  // Add rows in chunks to keep memory bounded for large datasets
  const CHUNK = 500;
  for (let i = 0; i < records.length; i += CHUNK) {
    const chunk = records.slice(i, i + CHUNK);
    chunk.forEach((r, idx) => {
      const row = ws.addRow({
        id:          r.id,
        received_at: r.received_at ? new Date(r.received_at).toLocaleString() : "",
        message:     r.message,
        barcode:     r.barcode ? String(r.barcode).replace(/\|/g, " | ") : "",
      });

      // Alternate row shading
      if ((i + idx) % 2 === 1) {
        row.eachCell((cell) => {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
        });
      }

      row.eachCell((cell) => {
        cell.border = {
          top: { style: "thin", color: { argb: "FFE2E8F0" } },
          bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
          left: { style: "thin", color: { argb: "FFE2E8F0" } },
          right: { style: "thin", color: { argb: "FFE2E8F0" } },
        };
      });
    });
  }

  ws.getRow(1).height = 20;
  ws.autoFilter = { from: "A1", to: "D1" };

  const buffer = await wb.xlsx.writeBuffer();
  return { buffer, fileName: getFileName() };
}

module.exports = { generateExcelBuffer };
