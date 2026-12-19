const FUSO = 'America/Sao_Paulo';
const COLUNAS = [
  'Pedido',
  'Cliente',
  'Produto',
  'Etapa',
  'Total (R$)',
  'Sinal (R$)',
  'Sinal confirmado',
  'Quitação confirmada',
  'Prazo de entrega',
  'Criado em',
  'Aprovado em',
  'Pronto em',
  'Entregue em',
  'Postado em',
  'Pasta do Drive',
];
const ETAPAS = {
  pendente: 'Pendente',
  orcamento: 'Orçamento',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovado: 'Aprovado',
  producao: 'Produção',
  aguardando_entrega: 'Aguardando cliente / pagamento final',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

function propriedadesBackup_() {
  const props = PropertiesService.getScriptProperties();
  const endpoint = props.getProperty('BACKUP_ENDPOINT');
  const secret = props.getProperty('BACKUP_SECRET');
  const rootId = props.getProperty('ROOT_FOLDER_ID');
  if (
    !/^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/backup-pedidos$/.test(endpoint || '') ||
    !secret ||
    secret.length < 32 ||
    !/^[A-Za-z0-9_-]{10,}$/.test(rootId || '')
  ) {
    throw new Error(
      'Configure BACKUP_ENDPOINT, BACKUP_SECRET e ROOT_FOLDER_ID nas propriedades do script.',
    );
  }
  return { endpoint, secret, rootId };
}

function instalarBackupSemanal() {
  propriedadesBackup_();
  const handler = 'gerarBackupPedidos';
  if (!ScriptApp.getProjectTriggers().some((trigger) => trigger.getHandlerFunction() === handler)) {
    ScriptApp.newTrigger(handler)
      .timeBased()
      .onWeekDay(ScriptApp.WeekDay.MONDAY)
      .atHour(4)
      .inTimezone(FUSO)
      .create();
  }
}

function dataLocal_(value) {
  return value ? Utilities.formatDate(new Date(value), FUSO, 'dd/MM/yyyy HH:mm') : '';
}

function textoSeguro_(value) {
  // Protege a planilha contra interpretação de fórmulas em dados cadastrados.
  const text = String(value || '');
  return /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? "'" + text : text;
}

function linhaPedido_(pedido) {
  const prazo = pedido.prazo_entrega ? pedido.prazo_entrega.split('-').reverse().join('/') : '';
  return [
    textoSeguro_(pedido.numero),
    textoSeguro_(pedido.cliente),
    textoSeguro_(pedido.produto),
    ETAPAS[pedido.etapa] || textoSeguro_(pedido.etapa),
    pedido.total_centavos == null ? '' : pedido.total_centavos / 100,
    pedido.sinal_centavos == null ? '' : pedido.sinal_centavos / 100,
    pedido.sinal_centavos > 0 ? (pedido.sinal_confirmado ? 'Sim' : 'Pendente') : '',
    pedido.quitacao_confirmada ? 'Sim' : '',
    prazo,
    dataLocal_(pedido.criado_em),
    dataLocal_(pedido.aprovado_em),
    dataLocal_(pedido.pronto_em),
    dataLocal_(pedido.entregue_em),
    dataLocal_(pedido.postado_em),
    pedido.pasta_drive_id
      ? 'https://drive.google.com/drive/folders/' + encodeURIComponent(pedido.pasta_drive_id)
      : '',
  ];
}

function lerPagina_(config, ate, depois) {
  const query = depois
    ? '?ate=' + encodeURIComponent(ate) + '&depois=' + encodeURIComponent(depois)
    : '';
  const result = UrlFetchApp.fetch(config.endpoint + query, {
    method: 'post',
    headers: { Authorization: 'Bearer ' + config.secret },
    muteHttpExceptions: true,
    followRedirects: false,
  });
  if (result.getResponseCode() !== 200) {
    throw new Error(
      'A exportação não respondeu. Confira a função do Supabase e o segredo de backup.',
    );
  }
  const page = JSON.parse(result.getContentText());
  if (
    !Array.isArray(page.pedidos) ||
    typeof page.ate !== 'string' ||
    (ate && page.ate !== ate) ||
    (page.depois && (!page.pedidos.length || page.depois === depois))
  ) {
    throw new Error('A exportação retornou uma página inválida.');
  }
  return page;
}

function gerarBackupPedidos() {
  const config = propriedadesBackup_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) throw new Error('Já existe uma exportação em andamento.');
  let file;
  try {
    const root = DriveApp.getFolderById(config.rootId);
    const matches = root.getFoldersByName('Backups de pedidos');
    const folder = matches.hasNext() ? matches.next() : root.createFolder('Backups de pedidos');
    let page = lerPagina_(config, null, null);
    const stamp = Utilities.formatDate(new Date(page.ate), FUSO, 'yyyy-MM-dd HH-mm-ss');
    const spreadsheet = SpreadsheetApp.create('Plano Z — Pedidos ' + stamp);
    file = DriveApp.getFileById(spreadsheet.getId());
    const sheet = spreadsheet.getSheets()[0].setName('Pedidos');
    sheet
      .getRange(1, 1, 1, COLUNAS.length)
      .setValues([COLUNAS])
      .setFontWeight('bold')
      .setBackground('#193B60')
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    let row = 2;
    for (;;) {
      if (page.pedidos.length) {
        const rows = page.pedidos.map(linhaPedido_);
        const extra = row + rows.length - 1 - sheet.getMaxRows();
        if (extra > 0) sheet.insertRowsAfter(sheet.getMaxRows(), extra);
        sheet.getRange(row, 1, rows.length, COLUNAS.length).setValues(rows);
        row += rows.length;
      }
      if (!page.depois) break;
      page = lerPagina_(config, page.ate, page.depois);
    }
    if (row > 2) sheet.getRange(2, 5, row - 2, 2).setNumberFormat('#,##0.00');
    sheet.autoResizeColumns(1, COLUNAS.length);
    SpreadsheetApp.flush();
    file.moveTo(folder);
    console.log('Pedidos exportados: ' + (row - 2));
    return spreadsheet.getUrl();
  } catch (error) {
    if (file) file.setTrashed(true);
    throw error;
  } finally {
    lock.releaseLock();
  }
}
