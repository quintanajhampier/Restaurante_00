import { jsPDF } from 'jspdf'

export interface ExpensePdfRow {
  date: string
  item: string
  supplier: string
  quantity: string
  total: string
}

export interface ExpensePdfData {
  rangeLabel: string
  totalLabel: string
  total: string
  expenses: ExpensePdfRow[]
}

export function generateExpensePdf(data: ExpensePdfData): void {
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
  doc.text('REPORTE DE GASTOS E INSUMOS', margin + 48, 56)
  doc.setFontSize(8)
  doc.text(new Date().toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' }), pageW - margin, 44, { align: 'right' })

  y = 120
  doc.setTextColor(40, 44, 39)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.text(`Gastos · ${data.rangeLabel}`, margin, y)
  y += 22

  // Tarjeta del total del período
  const colW = (pageW - margin * 2 - 16) / 2
  doc.setFillColor(247, 246, 241)
  doc.roundedRect(margin, y, colW, 38, 6, 6, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7)
  doc.setTextColor(130, 132, 124)
  doc.text(data.totalLabel.toUpperCase(), margin + 12, y + 14)
  doc.setFontSize(12)
  doc.setTextColor(40, 44, 39)
  doc.text(data.total, margin + 12, y + 30)
  y += 56

  // Tabla de registros
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(40, 44, 39)
  doc.text('REGISTROS DEL PERÍODO', margin, y)
  y += 14

  const colX = [margin, margin + 90, margin + 300, pageW - margin - 220, pageW - margin]
  const drawHead = () => {
    doc.setFillColor(247, 246, 241)
    doc.rect(margin, y - 10, pageW - margin * 2, 22, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7)
    doc.setTextColor(130, 132, 124)
    doc.text('FECHA', colX[0], y + 4)
    doc.text('INSUMO', colX[1], y + 4)
    doc.text('PROVEEDOR', colX[2], y + 4)
    doc.text('CANTIDAD', colX[3], y + 4, { align: 'right' })
    doc.text('TOTAL', colX[4], y + 4, { align: 'right' })
    y += 26
  }
  drawHead()

  if (data.expenses.length === 0) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(120, 122, 115)
    doc.text('Sin gastos registrados en este período.', margin, y)
  } else {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    for (const e of data.expenses) {
      if (y > pageH - 60) {
        doc.addPage()
        y = 56
        drawHead()
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8.5)
      }
      const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text
      doc.setTextColor(60, 62, 57)
      doc.text(e.date, colX[0], y)
      doc.text(clip(e.item, 40), colX[1], y)
      doc.text(clip(e.supplier, 26), colX[2], y)
      doc.text(e.quantity, colX[3], y, { align: 'right' })
      doc.setFont('helvetica', 'bold')
      doc.text(e.total, colX[4], y, { align: 'right' })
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
  doc.text(`Casa Misti · Gastos del período · Generado automáticamente`, margin, pageH - 28)

  const stamp = new Date().toISOString().slice(0, 10)
  doc.save(`reporte-gastos-casa-misti-${stamp}.pdf`)
}
