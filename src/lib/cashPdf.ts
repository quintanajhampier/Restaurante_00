import { jsPDF } from 'jspdf'

export interface CashPdfRow {
  date: string
  table: string
  method: string
  reference: string
  status: string
  total: string
}

export interface CashPdfData {
  rangeLabel: string
  totals: { label: string; value: string }[]
  rows: CashPdfRow[]
}

export function generateCashPdf(data: CashPdfData): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const margin = 48
  let y = 0

  // Encabezado Casa Misti
  doc.setFillColor(32, 35, 31)
  doc.rect(0, 0, pageW, 88, 'F')
  doc.setFillColor(211, 95, 62)
  doc.circle(margin + 18, 44, 18, 'F')
  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(20)
  doc.text('Casa Misti', margin + 48, 40)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(200, 203, 195)
  doc.text('REGISTRO DE COBROS', margin + 48, 56)
  doc.setFontSize(8)
  doc.text(new Date().toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' }), pageW - margin, 44, { align: 'right' })

  y = 120
  doc.setTextColor(40, 44, 39)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.text(data.rangeLabel, margin, y)
  y += 22

  // Totales por método de pago
  const colW = (pageW - margin * 2 - 16) / 2
  data.totals.forEach((t, i) => {
    const cx = margin + (i % 2) * (colW + 16)
    const cy = y + Math.floor(i / 2) * 46
    doc.setFillColor(247, 246, 241)
    doc.roundedRect(cx, cy, colW, 38, 6, 6, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7)
    doc.setTextColor(130, 132, 124)
    doc.text(t.label.toUpperCase(), cx + 12, cy + 14)
    doc.setFontSize(12)
    doc.setTextColor(40, 44, 39)
    doc.text(t.value, cx + 12, cy + 30)
  })
  y += Math.ceil(data.totals.length / 2) * 46 + 14

  // Detalle de cobros
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(40, 44, 39)
  doc.text('DETALLE DE COBROS DEL CICLO', margin, y)
  y += 12

  if (data.rows.length === 0) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(120, 122, 115)
    doc.text('Sin cobros registrados en este ciclo.', margin, y)
  } else {
    const colX = [margin, margin + 135, margin + 235, margin + 335, pageW - margin - 70, pageW - margin]
    const drawHead = () => {
      doc.setFillColor(247, 246, 241)
      doc.rect(margin, y - 10, pageW - margin * 2, 22, 'F')
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(7)
      doc.setTextColor(130, 132, 124)
      doc.text('FECHA Y HORA', colX[0], y + 4)
      doc.text('MESA', colX[1], y + 4)
      doc.text('MÉTODO', colX[2], y + 4)
      doc.text('REFERENCIA', colX[3], y + 4)
      doc.text('ESTADO', colX[4], y + 4)
      doc.text('TOTAL', colX[5], y + 4, { align: 'right' })
      y += 26
    }
    drawHead()
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    for (const r of data.rows) {
      if (y > pageH - 60) {
        doc.addPage()
        y = 56
        drawHead()
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8.5)
      }
      doc.setTextColor(60, 62, 57)
      doc.text(r.date, colX[0], y)
      doc.text(r.table, colX[1], y)
      doc.text(r.method, colX[2], y)
      doc.text(r.reference, colX[3], y)
      doc.text(r.status, colX[4], y)
      doc.setFont('helvetica', 'bold')
      doc.text(r.total, colX[5], y, { align: 'right' })
      doc.setFont('helvetica', 'normal')
      doc.setDrawColor(233, 232, 226)
      doc.line(margin, y + 5, pageW - margin, y + 5)
      y += 20
    }
  }

  // Pie
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(150, 152, 145)
  doc.text(`Casa Misti · ${data.rangeLabel} · Generado automáticamente`, margin, pageH - 28)

  const stamp = new Date().toISOString().slice(0, 10)
  doc.save(`cobros-casa-misti-${stamp}.pdf`)
}
