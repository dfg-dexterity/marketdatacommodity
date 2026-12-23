// Teste de navegador da ferramenta de fixação: os três casos de conferência digitados na tela, com as
// respostas de /api simuladas (sem rede). Fica fora do `npm test` porque precisa do Chromium:
//   PORT=8151 npm run dev   e, em outro terminal,   node tests/fixacao.smoke.cjs [pasta das capturas]
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

const BASE = process.env.BASE || 'http://localhost:8151'
const PASTA = process.argv[2]
const DATA = '2027-02-15'
const L = 'FGHJKMNQUVXZ'
const ct = (codigo, vencimento, ajuste, ajuste_anterior = ajuste) => ({ ticker: codigo + L[Number(vencimento.slice(5)) - 1] + vencimento.slice(2, 4), codigo, vencimento, ajuste, ajuste_anterior })
const API = {
  '/api/pregoes': { hoje: DATA, datas: ['2027-02-15', '2027-02-12', '2027-02-11'] },
  '/api/contratos': { data: DATA, contratos: { SJCF27: { codigo: 'SJC', vencimento: '2026-12-29' }, CCMH27: { codigo: 'CCM', vencimento: '2027-03-15' } } },
  '/api/pregao': { data: DATA, contratos: [ct('CCM', '2027-03', 75.3, 74.9), ct('CCM', '2027-05', 76.1, 75.8), ct('CCM', '2027-07', 74), ct('SJC', '2027-03', 22.5), ct('SJC', '2027-05', 22.95), ct('SJC', '2027-07', 23.4), ct('BGI', '2027-02', 330), ct('BGI', '2027-05', 325), ct('SOY', '2027-05', 457.6), ct('ICF', '2027-03', 341.4), ct('ETH', '2027-03', 3369)] },
}

async function abrir(b, { largura, embed, dolar }) {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, deviceScaleFactor: 2 })
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  const erros = []
  p.on('pageerror', (e) => erros.push(String(e)))
  await p.clock.setFixedTime(new Date('2027-02-15T22:00:00Z'))
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.pathname.startsWith('/api/')) {
      const corpo = u.pathname === '/api/indicadores' ? { data: DATA, dolar } : API[u.pathname]
      return r.fulfill({ json: corpo })
    }
    return u.origin === BASE ? r.continue() : r.abort()
  })
  await p.goto(`${BASE}/fixacao/${embed ? '?embed=1' : ''}`)
  await p.waitForSelector('.total')
  return { p, erros }
}

/** Digita um caso inteiro, partindo de "Limpar". */
async function digitar(p, { mercadoria, volume, unidade, base, aberto, linhas }) {
  await p.click(`#mercadorias button:text-is("${mercadoria}")`)
  await p.click('#limpar')
  if (unidade) await p.selectOption('#unidade', unidade)
  await p.fill('#volumeTotal', volume)
  if (!(await p.locator('#opcoes').evaluate((d) => d.open))) await p.click('#opcoes summary')
  await p.fill('#base', base)
  await p.selectOption('#vencAberto', aberto)
  for (const [i, l] of linhas.entries()) {
    if (i) await p.click('#adicionar')
    if (l.tipo === 'termo') await p.selectOption(`#l${i}-tipo`, 'termo')
    await p.selectOption(`#l${i}-vencimento`, l.venc)
    await p.fill(`#l${i}-quantidade`, l.qtd)
    await p.fill(`#l${i}-preco`, l.preco)
    if (l.moeda) await p.selectOption(`[aria-label="Moeda do preço"]`, l.moeda)
  }
  await p.click('#calcular')
}
const fut = (venc, qtd, preco) => ({ venc, qtd, preco })
const casos = [
  { dolar: 5.5, mercadoria: 'Milho', volume: '120.000', base: '-4', aberto: '2027-03', linhas: [fut('2027-03', '80', '72,50'), fut('2027-05', '40', '78'), { tipo: 'termo', venc: '2027-03', qtd: '24.000', preco: '70' }],
    espera: ['−R$ 97.800,00', '−US$ 17.781,82', '65%', '42.000 sc', '93 contratos + 150 sc', 'R$ 70,23', '−R$ 66.600,00', '−R$ 31.200,00'] },
  { dolar: 5.4, mercadoria: 'Soja CME', volume: '30.000', unidade: 't', base: '0', aberto: '2027-07', linhas: [fut('2027-05', '400', '23,80'), fut('2027-07', '300', '23,10')],
    espera: ['US$ 112.500,00', 'R$ 607.500,00', '63%', 'US$ 23,50', 'R$ 126,90', 'US$ 23,46', 'R$ 126,70'] },
  { dolar: 5.4, mercadoria: 'Soja CME', volume: '60.000', base: '-1,20', aberto: '2027-03', linhas: [fut('2027-03', '60', '24'), { tipo: 'termo', venc: '2027-03', qtd: '30.000', preco: '128', moeda: 'BRL' }, fut('2027-01', '10', '23'), fut('2027-09', '20', '23,50')],
    faltando: ['2027-09', '23,90'], espera: ['US$ 109.011,11', 'R$ 588.660,00', '117,5%', '10.500 sc', 'vencida: fora do MtM', 'R$ 124,51', 'R$ 126,17'] },
]

;(async () => {
  const b = await chromium.launch()
  const rodar = async (largura, embed) => { for (const [n, caso] of casos.entries()) {
    const nome = `caso ${n + 1}, ${largura}px${embed ? ', incorporado' : ''}`
    const { p, erros } = await abrir(b, { largura, embed, dolar: caso.dolar })
    assert.match(await p.innerText('#avisoExemplo'), /Exemplo fictício/, nome)
    if (PASTA && n === 0 && !embed) await p.screenshot({ path: `${PASTA}/exemplo-${largura}.png`, fullPage: true })
    await digitar(p, caso)
    if (caso.faltando) {
      assert.equal(await p.locator('.total').count(), 0, `${nome}: total parcial`)
      assert.equal(await p.locator('#convites').isVisible(), false, nome)
      await p.fill(`#m-${caso.faltando[0]}`, caso.faltando[1])
      await p.press(`#m-${caso.faltando[0]}`, 'Tab')
    }
    const texto = (await p.innerText('#saida')).replace(/\u00a0/g, ' ')
    for (const t of caso.espera) assert.ok(texto.includes(t), `${nome}: faltou "${t}" em\n${texto}`)
    const sobra = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(sobra <= 0, `${nome}: rolagem horizontal de ${sobra}px`)
    if (PASTA && !embed) await p.screenshot({ path: `${PASTA}/caso${n + 1}-${largura}.png`, fullPage: true })
    // o e-mail só leva números se a pessoa marcar
    assert.ok(!(await p.getAttribute('#conversar', 'href')).includes('MtM%3A'), nome)
    await p.check('#incluirResumo')
    assert.ok((await p.getAttribute('#conversar', 'href')).includes('MtM%3A'), nome)
    // volta igual depois de recarregar
    await p.reload(); await p.waitForSelector('#saida .kpis')
    assert.equal(await p.inputValue('#volumeTotal'), caso.volume, nome)
    assert.deepEqual(erros, [], nome)
    console.log('ok', nome)
    if (PASTA && n === 0 && largura === 1280 && !embed) await p.pdf({ path: `${PASTA}/caso1.pdf`, format: 'A4', margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } })
    await p.context().close()
  } }
  // à tarde: o pregão de hoje só tem o café; a tela abre no anterior e avisa se a pessoa insistir em hoje
  const tarde = async () => {
    const ctx = await b.newContext(); const p = await ctx.newPage(); p.setDefaultTimeout(8000)
    await p.clock.setFixedTime(new Date('2027-02-15T18:00:00Z'))
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url())
      if (!u.pathname.startsWith('/api/')) return u.origin === BASE ? r.continue() : r.abort()
      const data = u.searchParams.get('data')
      const hoje = data === DATA
      if (u.pathname === '/api/pregao') return r.fulfill({ json: { data, contratos: hoje ? [ct('ICF', '2027-03', 340)] : API['/api/pregao'].contratos } })
      r.fulfill({ json: u.pathname === '/api/indicadores' ? { data, dolar: hoje ? null : 5.5 } : API[u.pathname] })
    })
    await p.goto(`${BASE}/fixacao/`); await p.waitForSelector('.total')
    assert.equal(await p.inputValue('#data'), '2027-02-12', 'tarde: abre no último pregão completo')
    await p.fill('#data', DATA); await p.waitForSelector('#avisoData .atencao')
    assert.match(await p.innerText('#avisoData'), /ainda não publicou todos os ajustes de 15\/02\/2027/)
    assert.equal(await p.locator('.total').count(), 0, 'tarde: total com preço faltando')
    await p.click('#avisoData button'); await p.waitForSelector('.total')
    await ctx.close(); console.log('ok pregão do dia incompleto')
  }
  await Promise.all([tarde(), rodar(1280, false), rodar(1280, true), rodar(390, false), rodar(390, true)])
  await b.close()
})().catch((e) => { console.error(e.message); process.exit(1) })
