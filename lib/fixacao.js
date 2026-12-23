// Fixação e MtM de commodities agrícolas — funções puras, sem DOM e sem rede. A página
// (fixacao/index.html) só lê os campos, chama calcularFixacao e mostra; nenhuma conta fica lá.
//
// Convenções
//   Sinal       positivo = ganho (direito), negativo = perda (obrigação), sempre da ótica da empresa.
//               Quem vai vender está vendido nas fixações (s = −1); quem vai comprar, comprado (s = +1).
//   Unidade     preços e volumes na unidade de cotação do contrato na B3 (catálogo em mercadorias.js).
//   Futuro      MtM = s × (ajuste − preço de entrada) × volume. É a soma dos ajustes diários: já passou
//               pelo caixa. Em contrato cotado em dólar, o valor em reais usa o dólar da data e por isso
//               é aproximado: no caixa, cada ajuste foi convertido pelo dólar do seu dia.
//   Termo       MtM = s × (ajuste + base − preço fixado) × volume, a realizar na entrega, SEM desconto a
//               valor presente. Termo em reais de mercadoria em dólar: mercado convertido pelo dólar à vista.
//   Base        preço da praça − futuro (mesma convenção de calculos.js).
//   Vencida     conta no volume e no preço médio; fica fora do MtM.
//   Total       nunca parcial: faltando um preço (ou o dólar) de posição em aberto, o total é null.
import { MERCADORIAS } from './mercadorias.js'

// Café conilon: na amostra da B3 de 19/11/2026 o ajuste por contrato vem multiplicado pelo dólar, embora
// o cadastro diga BRL. Fica fora até conferir a regra do contrato.
const FORA = new Set(['cafe-conilon'])
export const mercadoriasDaFixacao = () => MERCADORIAS.filter((m) => !FORA.has(m.id))

const numero = (x) => typeof x === 'number' && Number.isFinite(x)
const positivo = (x) => numero(x) && x > 0
const RE_VENCIMENTO = /^\d{4}-(0[1-9]|1[0-2])$/

/** "120.000" → 120000; "1.234,56" → 1234.56; "72,5" e "72.5" → 72.5; vazio ou texto → null. */
export function lerNumero(texto) {
  let s = String(texto ?? '').trim().replace(/\s/g, '').replace(/−/g, '-')
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d+,\d*$/.test(s)) s = s.replace(',', '.')
  return /^-?\d+(\.\d*)?$/.test(s) ? Number(s) : null
}

/** Volume informado numa das unidades aceitas → unidade do contrato. */
export function converterVolume(valor, unidade, mercadoria) {
  const u = mercadoria.unidadesVolume.find((x) => x.id === unidade)
  if (!u) throw new Error(`unidade ${unidade} não aceita para ${mercadoria.nome}`)
  // 9 casas: tira o ruído binário (30.000 t × 1000/60 = 500.000 sacas exatas)
  return numero(valor) ? Number((valor * u.fator).toFixed(9)) : null
}

/** Contrato já vencido na data? Com o vencimento exato da B3 ou, sem ele, pelo mês do código. */
export function estaVencido(vencimento, dataRef, vencimentoExato) {
  return vencimentoExato ? vencimentoExato < dataRef : vencimento < dataRef.slice(0, 7)
}

function somarMeses(vencimento, n) {
  const total = Number(vencimento.slice(0, 4)) * 12 + Number(vencimento.slice(5, 7)) - 1 + n
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/**
 * Vencimentos que a pessoa pode escolher: os listados no pregão, os dos últimos 12 meses (posições já
 * vencidas) e os próximos 24 meses que não estão listados. Entram todos os meses, e não só os de costume
 * do contrato: o pregão nem sempre lista todos, e a entrega a termo pode cair em qualquer um.
 */
export function vencimentosPossiveis(listados, dataRef) {
  const serie = (n, f) => Array.from({ length: n }, (_, i) => somarMeses(dataRef.slice(0, 7), f(i))).filter((v) => !listados.includes(v))
  return { listados: [...listados].sort(), anteriores: serie(12, (i) => -i - 1), outros: serie(25, (i) => i) }
}

/** O pregão já tem ajuste de todas as mercadorias? À tarde a B3 publica aos poucos (o café sai primeiro). */
export function pregaoCompleto(contratos) {
  return mercadoriasDaFixacao().every((m) => contratos.some((c) => c.codigo === m.codigo && numero(c.ajuste)))
}

export class ErroEntrada extends Error {
  constructor(campos) {
    super(campos.map((c) => c.mensagem).join(' '))
    this.campos = campos
  }
}

function validar({ mercadoria, sentido, volumeTotal, base, dolar, dolarTravado, posicoes }) {
  const campos = []
  const falta = (campo, mensagem) => campos.push({ campo, mensagem })
  if (sentido !== 'vender' && sentido !== 'comprar') falta('sentido', 'Escolha se você vai vender ou comprar.')
  if (!positivo(volumeTotal)) falta('volumeTotal', 'Informe o volume total, maior que zero.')
  if (!numero(base)) falta('base', 'Base inválida. Use 0 se não quiser considerar a base.')
  if (dolar !== null && !positivo(dolar)) falta('dolar', 'O dólar deve ser maior que zero.')
  if (dolarTravado !== null && !positivo(dolarTravado)) falta('dolarTravado', 'O dólar travado deve ser maior que zero.')
  posicoes.forEach((p, i) => {
    if (!RE_VENCIMENTO.test(p.vencimento ?? '')) falta(`posicoes.${i}.vencimento`, 'Escolha o vencimento.')
    if (p.tipo === 'futuro' && !(Number.isInteger(p.contratos) && p.contratos > 0)) {
      falta(`posicoes.${i}.quantidade`, `Futuro é negociado em contratos inteiros. 1 contrato = ${mercadoria.tamanhoTexto}.`)
    }
    if (p.tipo !== 'futuro' && !positivo(p.volume)) falta(`posicoes.${i}.quantidade`, 'Informe o volume, maior que zero.')
    if (!positivo(p.preco)) falta(`posicoes.${i}.preco`, 'Informe o preço, maior que zero.')
  })
  if (campos.length) throw new ErroEntrada(campos)
}

/**
 * entrada:
 *   mercadoria     item do catálogo
 *   sentido        'vender' | 'comprar'
 *   volumeTotal    na unidade do contrato (ver converterVolume)
 *   base           na unidade de cotação (0 = nível da bolsa)
 *   dolar          R$/US$ da data (null = não informado)
 *   dolarTravado   R$/US$ já travado; só entra no preço médio do volume fixado em dólar
 *   precoAberto    ajuste do vencimento de referência do volume a fixar
 *   posicoes       [{ tipo: 'futuro', contratos } | { tipo: 'termo', volume, moeda?: 'BRL' }, com
 *                    vencimento 'AAAA-MM', preco, mercado (ajuste ou null), mercadoAnterior?, vencido? }]
 * Lança ErroEntrada ({ campos: [{ campo, mensagem }] }). Valores monetários saem como { BRL, USD }.
 */
export function calcularFixacao(entrada) {
  const e = { base: 0, dolar: null, dolarTravado: null, precoAberto: null, posicoes: [], ...entrada }
  validar(e)
  const { mercadoria: m, volumeTotal, base, dolar, dolarTravado } = e
  const s = e.sentido === 'vender' ? -1 : 1
  const emDolar = m.moeda === 'USD'

  const nasDuas = (valor, moeda, d = dolar) =>
    moeda === 'BRL' ? { BRL: valor, USD: d ? valor / d : null } : { BRL: d ? valor * d : null, USD: valor }
  const somar = (lista) => {
    if (!lista.length || lista.some((x) => !x)) return null
    const soma = (k) => (lista.some((x) => x[k] === null) ? null : lista.reduce((t, x) => t + x[k], 0))
    return { BRL: soma('BRL'), USD: soma('USD') }
  }

  const posicoes = e.posicoes.map((p) => {
    const futuro = p.tipo === 'futuro'
    const moeda = !futuro && p.moeda === 'BRL' ? 'BRL' : m.moeda
    const volume = futuro ? p.contratos * m.tamanho : p.volume
    // preço de mercado comparável ao preço da linha: na moeda dela e, no termo, já com a base
    const naMoeda = (x) => (!numero(x) ? null : moeda === m.moeda ? x : dolar ? x * dolar : null)
    const mercado = naMoeda(numero(p.mercado) ? p.mercado + (futuro ? 0 : base) : null)
    const situacao = p.vencido ? 'vencida' : !numero(p.mercado) ? 'sem-preco' : mercado === null ? 'sem-dolar' : 'aberta'
    const aberta = situacao === 'aberta'
    const razao = numero(mercado) && mercado > 0 ? p.preco / mercado : 1
    return {
      ...p,
      moeda,
      volume,
      mercado: aberta ? mercado : null,
      situacao,
      mtm: aberta ? nasDuas(s * (mercado - p.preco) * volume, moeda) : null,
      ajusteDoDia: aberta && futuro && numero(p.mercadoAnterior) ? nasDuas(s * (p.mercado - p.mercadoAnterior) * volume, moeda) : null,
      precoDistante: razao > 3 || razao < 1 / 3,
    }
  })

  const abertas = posicoes.filter((p) => p.situacao !== 'vencida')
  const doTipo = (t) => abertas.filter((p) => p.tipo === t)
  const mtmDe = (lista) => somar(lista.map((p) => p.mtm))

  const fixado = posicoes.reduce((t, p) => t + p.volume, 0)
  const saldo = Number((volumeTotal - fixado).toFixed(9)) // negativo = fixou mais que o total
  const aFixar = Math.max(saldo, 0)
  const contratos = Math.floor(aFixar / m.tamanho + 1e-9)

  // Valor do volume fixado: o futuro trava o preço da bolsa, então recebe a base; o termo já é da praça.
  // O dólar travado só vale para o que foi fixado em dólar.
  const valorFixado = posicoes.length
    ? somar(posicoes.map((p) => {
        const valor = (p.tipo === 'futuro' ? p.preco + base : p.preco) * p.volume
        const v = nasDuas(valor, p.moeda)
        return p.moeda === 'USD' && dolarTravado ? { ...v, BRL: valor * dolarTravado } : v
      }))
    : { BRL: 0, USD: 0 }
  // Volume em aberto (ou o excesso, recomprado) ao preço de hoje na praça
  const valorAberto = saldo === 0 ? { BRL: 0, USD: 0 } : numero(e.precoAberto) ? nasDuas((e.precoAberto + base) * saldo, m.moeda) : null
  const dividir = (v, por) => v && { BRL: v.BRL === null ? null : v.BRL / por, USD: v.USD === null ? null : v.USD / por }

  return {
    moeda: m.moeda,
    posicoes,
    total: mtmDe(abertas),
    futuros: mtmDe(doTipo('futuro')),
    termos: mtmDe(doTipo('termo')),
    ajusteDoDia: somar(doTipo('futuro').map((p) => p.ajusteDoDia)),
    fixado,
    aFixar,
    excesso: Math.max(-saldo, 0),
    pctFixado: (fixado / volumeTotal) * 100,
    equivale: { contratos, resto: Number((aFixar - contratos * m.tamanho).toFixed(6)) },
    medioFixado: fixado > 0 ? dividir(valorFixado, fixado) : null,
    medioTotal: dividir(somar([valorFixado, valorAberto]), volumeTotal),
    semPreco: [...new Set(abertas.filter((p) => p.situacao === 'sem-preco').map((p) => p.vencimento))],
    faltaDolar: dolar === null && (emDolar || abertas.some((p) => p.situacao === 'sem-dolar')),
  }
}
