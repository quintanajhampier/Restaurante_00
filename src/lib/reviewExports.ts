import { jsPDF } from 'jspdf'
import type { Review } from '../types'
import { REVIEW_KINDS } from '../types'

const kindLabel = new Map<string, string>(REVIEW_KINDS.map((k) => [k.id, k.name]))

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric' })
const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })

// Exportación pensada para pegar a una IA y pedir ideas de mejora:
// texto plano limpio, un comentario por bloque.
export function buildReviewsTxt(reviews: Review[]): string {
  const lines: string[] = [
    `COMENTARIOS DE CLIENTES - CASA MISTI`,
    `Exportado: ${new Date().toLocaleString('es-PE')}`,
    `Total: ${reviews.length} comentarios`,
    '',
  ]
  for (const r of reviews) {
    lines.push('------------------------------')
    lines.push(`Fecha: ${fmtDate(r.createdAt)} ${fmtTime(r.createdAt)}`)
    lines.push(`Mesa: ${r.tableNumber || '-'}`)
    lines.push(`Tipo: ${kindLabel.get(r.kind) ?? r.kind}`)
    lines.push(`Puntuación: ${r.rating}/5`)
    lines.push(`Comentario: ${r.message}`)
  }
  return lines.join('\n')
}

export function downloadReviewsTxt(reviews: Review[]): void {
  const blob = new Blob([buildReviewsTxt(reviews)], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `comentarios-casa-misti-${new Date().toISOString().slice(0, 10)}.txt`
  a.click()
  URL.revokeObjectURL(url)
}

export function generateReviewsPdf(reviews: Review[]): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const margin = 48
  let y = 0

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
  doc.text('COMENTARIOS PRIVADOS DE CLIENTES', margin + 48, 56)
  doc.setFontSize(8)
  doc.text(new Date().toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' }), pageW - margin, 44, { align: 'right' })

  y = 120
  doc.setTextColor(40, 44, 39)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.text(`${reviews.length} comentarios`, margin, y)
  y += 22

  for (const r of reviews) {
    const msg = doc.splitTextToSize(r.message, pageW - margin * 2 - 10) as string[]
    const needed = 52 + msg.length * 12
    if (y + needed > pageH - 56) {
      doc.addPage()
      y = 56
    }
    doc.setFillColor(247, 246, 241)
    doc.roundedRect(margin, y - 10, pageW - margin * 2, needed - 4, 6, 6, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9)
    doc.setTextColor(40, 44, 39)
    doc.text(`Mesa ${r.tableNumber || '-'} · ${kindLabel.get(r.kind) ?? r.kind}`, margin + 10, y + 6)
    doc.text(`${r.rating}/5`, pageW - margin - 10, y + 6, { align: 'right' })
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(130, 132, 124)
    doc.text(`${fmtDate(r.createdAt)} ${fmtTime(r.createdAt)}`, margin + 10, y + 17)
    doc.setFontSize(8.5)
    doc.setTextColor(60, 62, 57)
    doc.text(msg, margin + 10, y + 29)
    y += needed
  }

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(150, 152, 145)
  doc.text('Casa Misti · Comentarios privados · Generado automáticamente', margin, pageH - 28)

  doc.save(`comentarios-casa-misti-${new Date().toISOString().slice(0, 10)}.pdf`)
}
