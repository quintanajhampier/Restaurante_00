import { jsPDF } from 'jspdf'

export interface ReportPdfSaleRow {
  date: string
  table: string
  quantity: number
  total: string
}

export interface ReportPdfData {
  rangeLabel: string
  periodLabel: string
  totals: { label: string; value: string }[]
  topProducts: { name: string; units: number; total: string }[]
  sales: ReportPdfSaleRow[]
}

export function generateReportPdf(data: ReportPdfData): void {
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
  doc.text('REPORTE DE VENTAS', margin + 48, 56)
  doc.setFontSize(8)
  doc.text(new Date().toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' }), pageW - margin, 44, { align: 'right' })

  y = 120
  doc.setTextColor(40, 44, 39)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.text(data.periodLabel, margin, y)
  y += 22

  // Totales del período
  const colW = (pageW - margin * 2 - 16) / 2
  const totalsSorted = [...data.totals]
  totalsSorted.forEach((t, i) => {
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
  y += Math.ceil(totalsSorted.length / 2) * 46 + 14

  const sectionTitle = (title: string) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10)
    doc.setTextColor(40, 44, 39)
    doc.text(title, margin, y)
    y += 12
  }

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 56) {
      doc.addPage()
      y = 56
    }
  }

  // Productos más vendidos
  if (data.topProducts.length > 0) {
    ensureSpace(30 + data.topProducts.length * 18)
    sectionTitle('PRODUCTOS MÁS VENDIDOS')
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    for (const p of data.topProducts) {
      ensureSpace(18)
      doc.setTextColor(60, 62, 57)
      doc.text(`${p.units} unid.`, margin, y)
      doc.text(p.name, margin + 60, y)
      doc.setFont('helvetica', 'bold')
      doc.text(p.total, pageW - margin, y, { align: 'right' })
      doc.setFont('helvetica', 'normal')
      y += 18
    }
    y += 10
  }

  // Detalle de ventas del período
  ensureSpace(60)
  sectionTitle('DETALLE DE VENTAS DEL PERÍODO')
  if (data.sales.length === 0) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(120, 122, 115)
    doc.text('Sin ventas registradas en este período.', margin, y)
    y += 20
  } else {
    const colX = [margin, margin + 150, pageW - margin - 170, pageW - margin]
    const drawHead = () => {
      doc.setFillColor(247, 246, 241)
      doc.rect(margin, y - 10, pageW - margin * 2, 22, 'F')
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(7)
      doc.setTextColor(130, 132, 124)
      doc.text('FECHA Y HORA', colX[0], y + 4)
      doc.text('MESA', colX[1], y + 4)
      doc.text('CANTIDAD', colX[2], y + 4, { align: 'right' })
      doc.text('TOTAL', colX[3], y + 4, { align: 'right' })
      y += 26
    }
    drawHead()
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    for (const s of data.sales) {
      if (y > pageH - 60) {
        doc.addPage()
        y = 56
        drawHead()
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8.5)
      }
      doc.setTextColor(60, 62, 57)
      doc.text(s.date, colX[0], y)
      doc.text(s.table, colX[1], y)
      doc.text(String(s.quantity), colX[2], y, { align: 'right' })
      doc.setFont('helvetica', 'bold')
      doc.text(s.total, colX[3], y, { align: 'right' })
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
  doc.save(`reporte-ventas-casa-misti-${stamp}.pdf`)
}
