import { brl, displayDate, quoteTerms, referenceNote } from './quote.js';

let libraries;
function loadScript(path) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL(path, import.meta.url).href;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error('Não foi possível carregar o gerador de PDF.'));
    };
    document.head.append(script);
  });
}
async function pdfLibraries() {
  if (!libraries) {
    libraries = (async () => {
      if (!window.jspdf?.jsPDF) await loadScript('./vendor/jspdf.umd.min.js');
      if (!window.jspdf?.jsPDF?.API?.autoTable)
        await loadScript('./vendor/jspdf.plugin.autotable.min.js');
      if (!window.jspdf?.jsPDF?.API?.autoTable) throw new Error('Gerador de PDF indisponível.');
      return window.jspdf.jsPDF;
    })().catch((error) => {
      libraries = null;
      throw error;
    });
  }
  return libraries;
}

async function imageData(value) {
  const blob =
    value instanceof Blob
      ? value
      : await fetch(value, { referrerPolicy: 'no-referrer' }).then((res) => {
          if (!res.ok) throw new Error('Imagem indisponível.');
          return res.blob();
        });
  const image = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 1800 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
      data: canvas.toDataURL('image/jpeg', 0.9),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    image.close();
  }
}

export async function downloadPDF(quote, options = {}) {
  const JsPDF = await pdfLibraries();
  const doc = new JsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true });
  doc.setProperties({ title: 'Orçamento · Plano Z', creator: 'Plano Z Impressões 3D' });
  const navy = '#193B60';
  const ink = '#172C42';
  const x = 15;
  const width = 180;
  let y = 52;
  const brandImage = document.querySelector('.brand img');
  const logo = brandImage?.complete && brandImage.naturalWidth ? brandImage : null;

  function head(title) {
    doc.setFillColor(navy);
    doc.rect(0, 0, 210, 38, 'F');
    doc.setDrawColor('#5E87B8');
    doc.setLineWidth(0.35);
    for (let i = 0; i < 4; i++) doc.line(169 + 7 * i, 0, 150 + 7 * i, 38);
    if (logo) {
      doc.addImage(logo, 'PNG', 15, 7, 14, 21, 'plano-z');
    }
    doc.setTextColor('#FFFFFF').setFont('helvetica', 'bold').setFontSize(19);
    doc.text('PLANO Z', logo ? 34 : 15, 17);
    doc.setFontSize(9).text('IMPRESSÕES 3D', logo ? 34 : 15, 24);
    doc.setFontSize(11).text(title, 195, 29, { align: 'right' });
    y = 51;
  }
  function line(text, opts = {}) {
    doc
      .setTextColor(opts.color || ink)
      .setFont('helvetica', opts.bold ? 'bold' : 'normal')
      .setFontSize(opts.size || 10);
    const lines = doc.splitTextToSize(String(text ?? ''), width);
    const step = opts.step || 5;
    for (const content of lines) {
      if (y > 270) {
        doc.addPage();
        head('ORÇAMENTO');
        doc.setTextColor(ink).setFont('helvetica', 'normal').setFontSize(10);
      }
      doc.text(content, x, y);
      y += step;
    }
    y += 2;
  }
  head(quote.status === 'rascunho' ? 'ORÇAMENTO · RASCUNHO' : 'ORÇAMENTO');
  line(
    `Cliente: ${quote.cliente_nome}${quote.cliente_telefone ? ' · ' + quote.cliente_telefone : ''}`,
    { bold: true },
  );
  line(`Data: ${displayDate(quote.data_orcamento)} · Versão ${quote.versao}`);
  doc.autoTable({
    startY: y,
    margin: { top: 18, bottom: 22, left: x, right: x },
    theme: 'grid',
    head: [['Serviço', 'Descrição', 'Qtd.', 'Valor unitário', 'Subtotal']],
    body: quote.itens.map((item) => [
      item.tipo,
      item.descricao,
      item.quantidade,
      brl(item.valor_unitario_centavos),
      brl(item.quantidade * item.valor_unitario_centavos),
    ]),
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: 2,
      textColor: ink,
      overflow: 'linebreak',
    },
    headStyles: { fillColor: navy, textColor: '#FFFFFF' },
    columnStyles: {
      0: { cellWidth: 31 },
      2: { cellWidth: 14, halign: 'right' },
      3: { cellWidth: 27, halign: 'right' },
      4: { cellWidth: 27, halign: 'right' },
    },
    rowPageBreak: 'avoid',
  });
  y = doc.lastAutoTable.finalY + 9;
  line('TOTAL  ' + brl(quote.total_centavos), { bold: true, size: 15, step: 8, color: navy });
  if (quote.sinal_centavos > 0) {
    line(
      `Sinal: ${brl(quote.sinal_centavos)}  ·  Restante: ${brl(quote.total_centavos - quote.sinal_centavos)}`,
      { bold: true },
    );
  }
  if (quote.observacoes) line('Observações: ' + quote.observacoes);
  const terms = quoteTerms(quote);
  line(terms.prazoText);
  line(terms.signalText);
  line(terms.validityText);
  line('Combine a forma de pagamento com o atendimento pelo WhatsApp.');

  const references = await Promise.all((options.images ?? []).slice(0, 4).map(imageData));
  if (references.length) {
    doc.addPage();
    head('REFERÊNCIAS DO PRODUTO');
    line('Cliente: ' + quote.cliente_nome, { bold: true });
    const cols = references.length === 1 ? 1 : 2;
    const rows = Math.ceil(references.length / cols);
    const cellWidth = (width - 6 * (cols - 1)) / cols;
    const cellHeight = (183 - 6 * (rows - 1)) / rows;
    const top = y + 2;
    references.forEach((image, i) => {
      const left = x + (i % cols) * (cellWidth + 6);
      const offset = top + Math.floor(i / cols) * (cellHeight + 6);
      const ratio = Math.min((cellWidth - 5) / image.width, (cellHeight - 5) / image.height);
      const w = image.width * ratio;
      const h = image.height * ratio;
      doc.setDrawColor('#C5D0DC').rect(left, offset, cellWidth, cellHeight);
      doc.addImage(
        image.data,
        'JPEG',
        left + (cellWidth - w) / 2,
        offset + (cellHeight - h) / 2,
        w,
        h,
      );
    });
    y = top + 191;
    line(referenceNote, { size: 9 });
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor('#C5D0DC').line(15, 280, 195, 280);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(navy);
    doc.text('Imagine. Personalize. Materialize.', 15, 286);
    doc.text(`${i} / ${pages}`, 195, 286, { align: 'right' });
  }
  const clean = (text) =>
    String(text)
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '');
  const name = clean(quote.cliente_nome).slice(0, 70) || 'Cliente';
  const title =
    clean(quote.itens.map((item) => item.descricao).join(' + ')).slice(0, 100) || 'Orçamento';
  const filename = `${name} - ${title}.pdf`;
  if (options.asFile) return new File([doc.output('blob')], filename, { type: 'application/pdf' });
  doc.save(filename);
}
