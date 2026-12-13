const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { TikTokLiveConnection, WebcastEvent, ControlEvent } = require('tiktok-live-connector');

const PORTA = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  fs.readFile(path.join(__dirname, 'index.html'), (err, html) => {
    res.writeHead(err ? 500 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(err ? 'Arquivo index.html não encontrado' : html);
  });
});
const wss = new WebSocketServer({ server });

// Cada aparelho que abre o jogo tem sua própria conexão com a live.
wss.on('connection', ws => {
  let live = null, timer = null, vez = 0;
  const enviar = msg => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const avisar = texto => { console.log(texto); enviar({ tipo: 'estado', texto }); };
  const tratarPresente = criarTratador(enviar);

  function desligar() {
    vez++;
    clearTimeout(timer);
    live?.disconnect().catch(() => {});
    live = null;
  }
  function conectar(usuario) {
    desligar();
    const minha = vez;
    let agendado = false;
    const tentarDeNovo = motivo => {
      if (agendado || minha !== vez) return;
      agendado = true;
      avisar(`${motivo} Tentando em 30s…`);
      timer = setTimeout(() => conectar(usuario), 30000);
    };
    avisar(`Conectando em @${usuario}…`);
    live = new TikTokLiveConnection(usuario);
    const atual = live;
    atual.on(WebcastEvent.GIFT, d => minha === vez && tratarPresente(d));
    atual.on(ControlEvent.DISCONNECTED, () => tentarDeNovo('Live desconectada.'));
    atual.on(ControlEvent.ERROR, e => console.log('Erro:', e?.info || e?.message || e));
    atual.connect()
      .then(() => minha === vez ? avisar(`Conectado: @${usuario}`) : atual.disconnect())
      .catch(e => { console.log(e.message || e); tentarDeNovo('Não conectou (a live está aberta?).'); });
  }

  ws.on('message', bruto => {
    let m;
    try { m = JSON.parse(bruto); } catch { return; }
    if (m?.tipo !== 'conectar') return;
    const usuario = String(m.usuario || '').trim().replace(/^@/, '');
    if (/^[\w.]{2,30}$/.test(usuario)) conectar(usuario);
    else avisar('Nome de conta inválido');
  });
  ws.on('close', desligar);
});

function criarTratador(enviar) {
// Presentes em sequência (combo) chegam várias vezes com contagem crescente:
// aplicamos só a diferença, para cada presente contar uma única vez.
const combos = new Map();
function quantidadeNova(d) {
  const total = d.repeatCount || 1;
  if (d.gift?.type !== 1) return total;
  const chave = `${d.user?.uniqueId}|${d.giftId}|${d.groupId}`;
  const antes = combos.get(chave) || 0;
  combos.set(chave, Math.max(antes, total));
  if (d.repeatEnd) setTimeout(() => combos.delete(chave), 10000);
  return Math.max(0, total - antes);
}

function tratarPresente(d) {
  const nome = (d.gift?.name || d.extendedGiftInfo?.name || '').trim().toLowerCase();
  let direcao = 0;
  if (nome === 'rose' || nome === 'rosa' || String(d.giftId) === '5655') direcao = -1;
  else if (nome === 'gg') direcao = 1;
  const qtd = quantidadeNova(d);
  console.log(`Presente: "${nome}" (id ${d.giftId}) x${qtd} de @${d.user?.uniqueId}`);
  if (direcao && qtd) {
    enviar({ tipo: 'presente', direcao, qtd, quem: d.user?.nickname || d.user?.uniqueId || 'alguém' });
  }
}
  return tratarPresente;
}

server.listen(PORTA, () => console.log(`Jogo em http://localhost:${PORTA}`));
