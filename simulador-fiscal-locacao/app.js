"use strict";

const TAX = Object.freeze({
  assessmentYear: 2027,
  referenceMonth: "outubro de 2026",
  reviewedOn: "14/12/2026",
  priorLimitCents: 26_050_000,
  currentLimitCents: 31_260_000,
  residentialDeductionCents: 65_100,
  minimumUnits: 4,
  cbsReferenceBasisPoints: 1050,
  cbsTransitionBasisPoints: 10,
  ibsBasisPoints: 10,
  ordinaryFraction: 0.30,
  seasonalFraction: 0.60
});

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = cents => brl.format(cents / 100);
const rate = basisPoints => (basisPoints / 10_000).toLocaleString("pt-BR", {
  style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2
});

function parseMoney(input) {
  const value = input.trim();
  if (value === "") return null;

  let normalized;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(value)) {
    normalized = value.replaceAll(".", "").replace(",", ".");
  } else if (/^\d+([,.]\d{1,2})?$/.test(value)) {
    normalized = value.replace(",", ".");
  } else {
    return NaN;
  }
  const cents = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(cents) && cents <= 100_000_000_000 ? cents : NaN;
}

function meetsThreshold(pair, limit) {
  return pair.count >= TAX.minimumUnits && pair.income > limit;
}

function classifyPortfolio(prior, current) {
  if (meetsThreshold(prior, TAX.priorLimitCents)) return "prior";
  if (meetsThreshold(current, TAX.currentLimitCents)) return "current";

  if (prior.count < TAX.minimumUnits &&
      current.count !== null && current.count < TAX.minimumUnits) {
    return "quantity";
  }
  return "below";
}

function estimateTax(kind, amount) {
  const deduction = kind === "residential" ? Math.min(amount, TAX.residentialDeductionCents) : 0;
  const base = amount - deduction;
  const fraction = kind === "seasonal" ? TAX.seasonalFraction : TAX.ordinaryFraction;
  const cbsRate = (TAX.cbsReferenceBasisPoints - TAX.cbsTransitionBasisPoints) * fraction;
  const ibsRate = TAX.ibsBasisPoints * fraction;
  const cbs = Math.round(base * cbsRate / 10_000);
  const ibs = Math.round(base * ibsRate / 10_000);
  return { deduction, base, cbsRate, ibsRate, cbs, ibs, total: cbs + ibs };
}

const byId = id => document.getElementById(id);
const portfolio = byId("portfolio");
const operation = byId("operation");
const profile = byId("profile");
const rental = byId("rental");
const amount = byId("amount");
const diagnostic = byId("diagnostic");
const invoice = byId("invoice");
const projection = byId("projection");
const estimate = byId("estimate");
let portfolioResult = "pending";

byId("threshold-note").textContent =
  `Referências de ${TAX.referenceMonth}: ${money(TAX.priorLimitCents)} para 2026 e ${money(TAX.currentLimitCents)} como referência para o limite majorado do próprio ano. Valores aproximados, sujeitos à atualização pelo IPCA e à divulgação oficial. O limite deve ser ultrapassado.`;
byId("version").textContent =
  `Revisão: ${TAX.reviewedOn}. Limites de receita e redutor residencial de ${money(TAX.residentialDeductionCents)} por imóvel/mês usam a referência aproximada de ${TAX.referenceMonth}. Confira os valores oficialmente aplicáveis à competência antes de apurar.`;

function optionalText(node, message = "") {
  node.textContent = message;
  node.hidden = !message;
}

function showDiagnostic(title, message, tone, invoiceText = "", projectionText = "") {
  diagnostic.dataset.tone = tone;
  diagnostic.querySelector("strong").textContent = title;
  diagnostic.querySelector("p").textContent = message;
  optionalText(invoice, invoiceText);
  optionalText(projection, projectionText);
}

function pendingPortfolio() {
  portfolioResult = "pending";
  showDiagnostic("Preencha os dados da carteira", "Use o exemplo para testar uma carteira fictícia.", "neutral");
  estimate.hidden = true;
}

function readPair(prefix, requirePair = false) {
  const countField = byId(`${prefix}-count`);
  const incomeField = byId(`${prefix}-income`);
  const count = countField.value === "" ? null : countField.valueAsNumber;
  const income = parseMoney(incomeField.value);

  if (Number.isNaN(income)) return { invalid: incomeField, error: "Informe um valor em reais, por exemplo 270.000,00." };
  if (!Number.isInteger(count) && count !== null) return { invalid: countField, error: "Informe um número inteiro de imóveis." };
  if ((requirePair || income !== null) && count === null) return { invalid: countField, error: "Informe a quantidade de imóveis para este período." };
  if ((requirePair || count !== null) && income === null) return { invalid: incomeField, error: "Informe a receita para este período, mesmo que seja zero." };
  if (count === 0 && income > 0) return { invalid: countField, error: "Confira a quantidade de imóveis que geraram a receita informada." };
  return { count, income };
}

function reportField(field, message) {
  field.setCustomValidity(message);
  field.reportValidity();
  field.setCustomValidity("");
}

function submitPortfolio(event) {
  event.preventDefault();
  estimate.hidden = true;
  if (profile.value === "regular") {
    portfolioResult = "regular";
    showDiagnostic(
      "Regime regular informado",
      "A pessoa jurídica no regime regular aplica as regras da locação mesmo com um único imóvel.",
      "in",
      "NFS-e de locação: confira o cronograma geral de 1º de janeiro de 2027 e as exceções da operação no Portal da NFS-e."
    );
    return;
  }
  if (profile.value === "review") {
    portfolioResult = "review";
    showDiagnostic(
      "Regime a confirmar",
      "Confirme com seu contador a atividade e o regime aplicável antes de concluir sobre IBS, CBS e NFS-e.",
      "warn"
    );
    return;
  }

  const prior = readPair("prior", true);
  const current = readPair("current");
  const projected = readPair("projected");
  const invalid = [prior, current, projected].find(pair => pair.invalid);
  if (invalid) {
    reportField(invalid.invalid, invalid.error);
    return;
  }
  if (projected.income !== null && current.income !== null && projected.income < current.income) {
    reportField(byId("projected-income"), "A projeção anual deve incluir a receita já recebida.");
    return;
  }
  if (projected.count !== null && current.count !== null && projected.count < current.count) {
    reportField(byId("projected-count"), "A projeção anual deve incluir os imóveis já locados.");
    return;
  }

  portfolioResult = classifyPortfolio(prior, current);
  const alerts = meetsThreshold(projected, TAX.currentLimitCents) && portfolioResult !== "prior" && portfolioResult !== "current"
    ? "Alerta: a projeção ultrapassa os dois critérios estimados de 2027. Acompanhe os recebimentos e imóveis efetivos."
    : "";

  if (portfolioResult === "prior") {
    showDiagnostic("Indício de enquadramento desde janeiro",
      "Os dados recebidos em 2026 passam nos dois critérios com o limite de referência.", "warn",
      "Se confirmado o enquadramento, confira a inscrição fiscal no CNPJ e a obrigação de NFS-e a partir de janeiro de 2027.");
  } else if (portfolioResult === "current") {
    showDiagnostic("Indício de enquadramento no próprio ano",
      "Os dados já realizados em 2027 passam nos dois critérios com o limite majorado de referência.", "warn",
      "Confirme o limite vigente e o início das obrigações cadastrais e de NFS-e com seu contador.");
  } else {
    const message = current.count === null
      ? "Os dados de 2026 não atingem os dois critérios usados na simulação. Informe os dados de 2027 para acompanhar o enquadramento ao longo do ano."
      : "Os dados realizados e informados não atingem simultaneamente os dois critérios nos períodos analisados.";
    showDiagnostic("Fora do enquadramento pelos dados informados", message, "neutral",
      "A NFS-e dos novos tributos não é exigida por esse enquadramento enquanto a PF estiver fora do regime regular. O IRPF segue suas próprias regras.", alerts);
  }
}

function submitOperation(event) {
  event.preventDefault();
  const cents = parseMoney(amount.value);
  if (cents === null || Number.isNaN(cents)) {
    reportField(amount, "Informe um valor em reais, por exemplo 5.000,00.");
    return;
  }
  const tax = estimateTax(rental.value, cents);
  const rendered = [
    ["Valor informado", money(cents)],
    ["Redutor social aproximado", money(tax.deduction)],
    ["Base estimada", money(tax.base)],
    [`CBS (${rate(tax.cbsRate)})`, money(tax.cbs)],
    [`IBS (${rate(tax.ibsRate)})`, money(tax.ibs)]
  ];
  const qualification = {
    pending: "Cenário hipotético. Simule a carteira para verificar se o regime regular se aplica.",
    quantity: "Cenário hipotético. A carteira informada não atingiu os critérios.",
    below: "Cenário hipotético. A carteira informada não atingiu os critérios.",
    review: "Cenário hipotético. O regime da carteira ainda precisa ser confirmado.",
    prior: "Estimativa condicionada à confirmação do enquadramento.",
    current: "Estimativa condicionada à confirmação do enquadramento e da data de início.",
    regular: "Estimativa com o regime regular informado."
  };
  const note = document.createElement("p");
  note.className = "status small";
  note.textContent = qualification[portfolioResult];
  const list = document.createElement("dl");
  list.className = "rows";
  for (const [label, value] of rendered) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    row.append(term, description);
    list.append(row);
  }
  const total = document.createElement("p");
  total.className = "total";
  const number = document.createElement("strong");
  number.textContent = money(tax.total);
  total.append("IBS + CBS estimados", number);
  estimate.replaceChildren(note, list, total);
  estimate.hidden = false;
}

function setProfile() {
  const isIndividual = profile.value === "pf";
  byId("pf-fields").hidden = !isIndividual;
  for (const field of byId("pf-fields").querySelectorAll("input")) field.disabled = !isIndividual;
}

function setRental() {
  const seasonal = rental.value === "seasonal";
  byId("amount-label").textContent = seasonal ? "Valor da operação de temporada (R$)" : "Aluguel tributável do mês (R$)";
  byId("amount-help").textContent = seasonal
    ? "Informe o valor tributável da operação, considerando as regras da hotelaria."
    : "Informe o aluguel sem IPTU, emolumentos do imóvel ou condomínio que estejam incluídos na cobrança.";
  estimate.hidden = true;
}

profile.addEventListener("change", setProfile);
rental.addEventListener("change", setRental);
portfolio.addEventListener("input", pendingPortfolio);
portfolio.addEventListener("submit", submitPortfolio);
operation.addEventListener("submit", submitOperation);
amount.addEventListener("input", () => { estimate.hidden = true; });
portfolio.addEventListener("reset", () => {
  operation.reset();
  queueMicrotask(() => {
    setProfile();
    setRental();
    pendingPortfolio();
  });
});

byId("example").addEventListener("click", () => {
  portfolio.reset();
  queueMicrotask(() => {
    byId("prior-count").value = "4";
    byId("prior-income").value = "270.000,00";
    rental.value = "commercial";
    setRental();
    amount.value = "5.000,00";
    portfolio.requestSubmit();
    operation.requestSubmit();
  });
});
