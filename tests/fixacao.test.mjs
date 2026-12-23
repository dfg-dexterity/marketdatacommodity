// Fixação e MtM: os três casos de conferência (preços fictícios) e as situações de limite.
import test from 'node:test'
import assert from 'node:assert/strict'
import { calcularFixacao, converterVolume, estaVencido, lerNumero, mercadoriasDaFixacao, pregaoCompleto, vencimentosPossiveis } from '../lib/fixacao.js'
import { MERCADORIAS, mercadoriaDe } from '../lib/mercadorias.js'

const perto = (real, esperado, casas = 2) => assert.ok(Math.abs(real - esperado) < 0.5 * 10 ** -casas, `esperado ${esperado}, veio ${real}`)
const fut = (vencimento, contratos, preco, mercado, extra = {}) => ({ tipo: 'futuro', vencimento, contratos, preco, mercado, ...extra })
const termo = (vencimento, volume, preco, mercado, extra = {}) => ({ tipo: 'termo', vencimento, volume, preco, mercado, ...extra })

const caso1 = {
  mercadoria: mercadoriaDe('milho'), sentido: 'vender', volumeTotal: 120000, base: -4, dolar: 5.5, precoAberto: 75.3,
  posicoes: [fut('2027-03', 80, 72.5, 75.3, { mercadoAnterior: 74.9 }), fut('2027-05', 40, 78, 76.1, { mercadoAnterior: 75.8 }), termo('2027-03', 24000, 70, 75.3)],
}
const caso2 = {
  mercadoria: mercadoriaDe('soja'), sentido: 'vender', volumeTotal: 500000, base: 0, dolar: 5.4, precoAberto: 23.4,
  posicoes: [fut('2027-05', 400, 23.8, 22.95), fut('2027-07', 300, 23.1, 23.4)],
}
const caso3 = (set27) => ({
  mercadoria: mercadoriaDe('soja'), sentido: 'vender', volumeTotal: 60000, base: -1.2, dolar: 5.4, precoAberto: 22.5,
  posicoes: [fut('2027-03', 60, 24, 22.5), termo('2027-03', 30000, 128, 22.5, { moeda: 'BRL' }), fut('2027-01', 10, 23, null, { vencido: true }), fut('2027-09', 20, 23.5, set27)],
})

test('caso 1: milho em R$, dois futuros e um termo', () => {
  const r = calcularFixacao(caso1)
  assert.deepEqual(r.posicoes.map((p) => Math.round(p.mtm.BRL * 100) / 100), [-100800, 34200, -31200])
  perto(r.total.BRL, -97800); perto(r.total.USD, -17781.82)
  perto(r.futuros.BRL, -66600); perto(r.termos.BRL, -31200)
  assert.equal(r.fixado, 78000); assert.equal(r.aFixar, 42000); perto(r.pctFixado, 65)
  assert.deepEqual(r.equivale, { contratos: 93, resto: 150 })
  perto(r.medioFixado.BRL, 70.2308, 4); perto(r.medioTotal.BRL, 70.605, 4)
  perto(r.ajusteDoDia.BRL, -(0.4 * 36000 + 0.3 * 18000))
})

test('caso 2: soja em US$, com e sem dólar travado', () => {
  const r = calcularFixacao(caso2)
  perto(r.total.USD, 112500); perto(r.total.BRL, 607500); perto(r.pctFixado, 63)
  perto(r.medioFixado.USD, 23.5, 4); perto(r.medioFixado.BRL, 126.9, 4)
  perto(r.medioTotal.USD, 23.463, 4); perto(r.medioTotal.BRL, 126.7002, 4)
  const t = calcularFixacao({ ...caso2, dolarTravado: 5.6 })
  perto(t.medioFixado.BRL, 131.6, 4); perto(t.medioFixado.USD, 23.5, 4)
  perto(t.total.BRL, 607500) // o dólar travado não muda o MtM da commodity
  assert.equal(converterVolume(30000, 't', mercadoriaDe('soja')), 500000)
})

test('caso 3: sem um preço não há total, nem parcial; volumes e médio continuam', () => {
  const r = calcularFixacao(caso3(null))
  assert.equal(r.total, null); assert.equal(r.futuros, null); assert.deepEqual(r.semPreco, ['2027-09'])
  perto(r.termos.BRL, 389400)
  perto(r.medioFixado.BRL, 124.5072, 4); perto(r.pctFixado, 117.5)
})

test('caso 3: termo em R$, vencido fora do MtM e excesso de fixação', () => {
  const r = calcularFixacao(caso3(23.9))
  perto(r.posicoes[0].mtm.BRL, 218700); perto(r.posicoes[1].mtm.BRL, 389400); perto(r.posicoes[1].mtm.USD, 72111.11)
  assert.equal(r.posicoes[2].mtm, null); assert.equal(r.posicoes[2].situacao, 'vencida')
  perto(r.posicoes[3].mtm.BRL, -19440)
  perto(r.total.BRL, 588660); perto(r.total.USD, 109011.11)
  assert.equal(r.excesso, 10500); assert.equal(r.aFixar, 0)
  perto(r.medioFixado.BRL, 124.5072, 4); perto(r.medioFixado.USD, 23.0569, 4); perto(r.medioTotal.BRL, 126.1675, 4)
})

test('comprador: mesmos números com o sinal invertido', () => {
  const r = calcularFixacao({ ...caso1, sentido: 'comprar' })
  perto(r.total.BRL, 97800); perto(r.medioFixado.BRL, 70.2308, 4)
})

test('sem fixação, 100% a mercado; total zero e sem preço médio fixado', () => {
  const r = calcularFixacao({ ...caso1, posicoes: [] })
  assert.equal(r.pctFixado, 0); assert.equal(r.medioFixado, null); perto(r.medioTotal.BRL, 71.3); assert.equal(r.total, null); assert.deepEqual(r.semPreco, [])
})

test('tudo fixado: o preço do volume em aberto não faz falta', () => {
  const r = calcularFixacao({ ...caso1, volumeTotal: 78000, precoAberto: null })
  assert.equal(r.aFixar, 0); perto(r.medioTotal.BRL, 70.2308, 4)
})

test('só posições vencidas: não há MtM em aberto', () => {
  const r = calcularFixacao({ ...caso1, posicoes: [fut('2027-01', 10, 70, null, { vencido: true })] })
  assert.equal(r.total, null); assert.equal(r.fixado, 4500); assert.deepEqual(r.semPreco, [])
})

test('sem dólar: mercadoria em R$ calcula em R$; em US$ só falta o R$', () => {
  const a = calcularFixacao({ ...caso1, dolar: null })
  perto(a.total.BRL, -97800); assert.equal(a.total.USD, null)
  const b = calcularFixacao({ ...caso2, dolar: null })
  perto(b.total.USD, 112500); assert.equal(b.total.BRL, null)
  const c = calcularFixacao({ ...caso3(23.9), dolar: null })
  assert.equal(c.total, null); assert.equal(c.faltaDolar, true)
})

test('entradas inválidas são recusadas com o campo', () => {
  const campos = (x) => { try { calcularFixacao({ ...caso1, ...x }) } catch (e) { return e.campos.map((c) => c.campo) } return [] }
  assert.deepEqual(campos({ volumeTotal: null }), ['volumeTotal'])
  assert.deepEqual(campos({ volumeTotal: 0 }), ['volumeTotal'])
  assert.deepEqual(campos({ posicoes: [fut('2027-03', 1.5, 70, 75)] }), ['posicoes.0.quantidade'])
  assert.deepEqual(campos({ posicoes: [fut('2027-03', 2, null, 75)] }), ['posicoes.0.preco'])
  assert.deepEqual(campos({ posicoes: [termo('2027-03', -5, 70, 75)] }), ['posicoes.0.quantidade'])
  assert.deepEqual(campos({ posicoes: [termo('', 5, 70, 75)] }), ['posicoes.0.vencimento'])
  assert.deepEqual(campos({ dolar: -1 }), ['dolar'])
})

test('preço digitado em outra escala gera aviso, sem travar a conta', () => {
  const r = calcularFixacao({ ...caso1, posicoes: [fut('2027-03', 80, 72500, 75.3)] })
  assert.equal(r.posicoes[0].precoDistante, true)
  assert.equal(calcularFixacao(caso1).posicoes.some((p) => p.precoDistante), false)
  // R$ 128 em soja cotada em US$: convertido, está perto do mercado
  assert.equal(calcularFixacao(caso3(23.9)).posicoes.some((p) => p.precoDistante), false)
})

test('conversões de volume de todas as mercadorias', () => {
  const c = (v, u, m) => converterVolume(v, u, mercadoriaDe(m))
  assert.equal(c(7200, 't', 'milho'), 120000); assert.equal(c(1000, 'sc', 'soja-santos'), 60)
  assert.equal(c(30000, 'L', 'etanol'), 30); assert.equal(c(330, '@', 'boi'), 330)
  assert.throws(() => c(1, 't', 'boi'))
  for (const m of MERCADORIAS) assert.equal(m.unidadesVolume[0].fator, 1, m.id)
})

test('conilon fica de fora até a conferência na B3', () => {
  assert.deepEqual(mercadoriasDaFixacao().map((m) => m.id), ['boi', 'milho', 'soja', 'soja-santos', 'cafe-arabica', 'etanol'])
})

test('vencido: vale a data exata da B3; sem ela, o mês', () => {
  // a mini de soja jan/27 vence em 29/12/2026
  assert.equal(estaVencido('2027-01', '2026-12-30', '2026-12-29'), true)
  assert.equal(estaVencido('2027-01', '2026-12-29', '2026-12-29'), false)
  assert.equal(estaVencido('2027-01', '2027-01-31'), false)
  assert.equal(estaVencido('2027-01', '2027-02-01'), true)
})

test('vencimentos: listados, meses anteriores e os que não têm preço, sem repetir', () => {
  const v = vencimentosPossiveis(['2027-03', '2027-01'], '2026-12-22')
  assert.deepEqual(v.listados, ['2027-01', '2027-03'])
  assert.deepEqual([v.anteriores[0], v.anteriores.at(-1)], ['2026-11', '2025-12'])
  assert.deepEqual([v.outros[0], v.outros[1], v.outros.at(-1)], ['2026-12', '2027-02', '2028-12'])
  assert.ok(!v.outros.includes('2027-03'))
})

test('pregão do dia incompleto: só vale com ajuste de todas as mercadorias', () => {
  // como a B3 respondia às 15h de 23/12/2026: só o café arábica
  assert.equal(pregaoCompleto([{ codigo: 'ICF', ajuste: 340 }]), false)
  const todos = mercadoriasDaFixacao().map((m) => ({ codigo: m.codigo, ajuste: 1 }))
  assert.equal(pregaoCompleto(todos), true)
  assert.equal(pregaoCompleto(todos.map((c) => (c.codigo === 'CCM' ? { ...c, ajuste: null } : c))), false)
})

test('números em português', () => {
  assert.equal(lerNumero('120.000'), 120000); assert.equal(lerNumero('1.234,56'), 1234.56); assert.equal(lerNumero('72,5'), 72.5)
  assert.equal(lerNumero('-4,00'), -4); assert.equal(lerNumero('−4,00'), -4); assert.equal(lerNumero('5.5'), 5.5)
  assert.equal(lerNumero(''), null); assert.equal(lerNumero('abc'), null)
})
