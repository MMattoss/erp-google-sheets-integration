// Client-specific configuration is supplied at runtime, never committed.
function requiredEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const unitA = requiredEnv("ERP_STORE_A_NAME")
const unitB = requiredEnv("ERP_STORE_B_NAME")
const idUnitA = requiredEnv("ERP_STORE_A_ID")
const idUnitB = requiredEnv("ERP_STORE_B_ID")
const rotaVendas = "vendas"
const rotaOrdens = "ordens_servicos"
const rangeIdMain = "AD2:AD"
const rangeIdOutras = "L2:L"

// Errors from external services can contain credentials or business records.
// Preserve process termination without printing raw error objects.
process.on("uncaughtException", () => {
  console.error("Erro fatal na integração.");
  process.exit(1);
});
process.on("unhandledRejection", () => {
  console.error("Falha não tratada na integração.");
  process.exit(1);
});

const { google } = require("googleapis")
const request = require("request")
const mongoose = require("mongoose")
const cron = require("node-cron")

const ordemSchema = require("./Schemas/ordemSchema")
const vendaSchema = require("./Schemas/vendaSchema")
const Ordem = mongoose.model("Ordem", ordemSchema)
const Venda = mongoose.model("Venda", vendaSchema)

const spreadsheetId = requiredEnv("GOOGLE_SHEETS_SPREADSHEET_ID")

mongoose.connect(requiredEnv("MONGODB_URI"))
  .then(() => console.log('Connected!'))
  .catch((error) => {
    console.log('Erro ao conectar ao MongoDB')
  })


function fazerRequisiçao(rota, idLoja, pagina) {
  return new Promise((resolve, reject) => {
    request({
      method: 'GET',
      url: `https://api.gestaoclick.com/${rota}?loja_id=${idLoja}&pagina=${pagina}`,
      headers: {
        'Content-Type': 'application/json',
        'access-token': requiredEnv("ERP_ACCESS_TOKEN"),
        'secret-access-token': requiredEnv("ERP_SECRET_ACCESS_TOKEN")
      }
    }, function (error, response, body) {
      if (error) {
        reject(error)
      }
      else {
        console.log('Status:', response.statusCode);
        resolve(JSON.parse(body))
      }
    });
  })
}

async function inserirOrdens(nomeLoja, idLoja) {
  console.log(`Iniciando processamento de ordens unidade configurada`)

  let pagina = 1;
  let totalPaginas = 1;
  do {
    let ordens = await fazerRequisiçao(rotaOrdens, idLoja, pagina);

    const auth = new google.auth.GoogleAuth({
      keyFile: requiredEnv("GOOGLE_APPLICATION_CREDENTIALS"),
      scopes: "https://www.googleapis.com/auth/spreadsheets"
    })
    const client = await auth.getClient()
    const googleSheets = google.sheets({
      version: "v4",
      auth: client
    })

    for (let i = 0; i < (ordens.data && []).length; i++) {
      const ordemRecebida = ordens.data[i]
      const ordemExistente = await Ordem.findOne({ idOrdem: ordemRecebida.id })

      if (!ordemExistente) {

        const novaOrdem = new Ordem({
          idOrdem: ordemRecebida.id
        })
        await novaOrdem.save()

        let success = false;
        let backoffTime = 1000;

        // GERAL
        const dadosGerais = [
          ordemRecebida.nome_loja,
          ordemRecebida.nome_cliente,
          ordemRecebida.nome_vendedor,
          ordemRecebida.nome_tecnico,
          ordemRecebida.data_entrada,
          ordemRecebida.data_saida,
          ordemRecebida.nome_situacao,
          ordemRecebida.valor_total,
          ordemRecebida.valor_servicos,
          ordemRecebida.valor_produtos,
          ordemRecebida.valor_custo,
          ordemRecebida.desconto_valor,
          ordemRecebida.desconto_porcentagem,
          ordemRecebida.valor_frete,
          ordemRecebida.nome_transportadora,
          ordemRecebida.condicao_pagamento,
          ordemRecebida.numero_parcelas,
          ordemRecebida.data_primeira_parcela,
          ordemRecebida.situacao_financeiro,
          ordemRecebida.intervalo_dias,
          ordemRecebida.situacao_estoque,
          ordemRecebida.nome_canal_venda,
          ordemRecebida.nome_centro_custo,
          ordemRecebida.cadastrado_em,
          ordemRecebida.modificado_em
        ]

        // EQUIPAMENTOS
        let todosEquipamentos = [];
        for (let x = 0; x < ordemRecebida.equipamentos.length; x++) {
          const filtroEquipamento = [
            ordemRecebida.equipamentos[x].equipamento.equipamento,
            ordemRecebida.equipamentos[x].equipamento.marca,
            ordemRecebida.equipamentos[x].equipamento.modelo,
            ordemRecebida.equipamentos[x].equipamento.serie
          ]

          todosEquipamentos.push(filtroEquipamento)
        }
        const equipamento = todosEquipamentos.flat()

        // IDS
        const ids = [
          ordemRecebida.id,
          ordemRecebida.cliente_id,
          ordemRecebida.vendedor_id,
          ordemRecebida.tecnico_id,
          ordemRecebida.situacao_id,
          ordemRecebida.transportadora_id,
          ordemRecebida.centro_custo_id
        ]

        // TODOS OS DADOS DA PRIMEIRA PÁGINA
        const dadosFiltrados = [...dadosGerais, ...equipamento, ...ids]

        // LOOP PARA INSERIR TODOS OS DADOS E EVITAR EXCEDER COTA DA API DO GOOGLE SHEETS
        while (!success) {
          try {

            // INSERIR DADOS FILTRADOS
            await googleSheets.spreadsheets.values.append({
              auth,
              spreadsheetId,
              range: `Ordens!A2`,
              valueInputOption: "RAW",
              resource: {
                values: [
                  dadosFiltrados
                ]
              }
            })

            // INSERIR SERVIÇOS EM SUA PÁGINA
            if ("servicos" in ordemRecebida && ordemRecebida.servicos.length > 0) {
              for (let k = 0; k < ordemRecebida.servicos.length; k++) {
                await googleSheets.spreadsheets.values.append({
                  auth,
                  spreadsheetId,
                  range: `Serviços!A${2 + k}:M${2 + k}`,
                  valueInputOption: "RAW",
                  resource: {
                    values: [
                      [
                        ordemRecebida.nome_loja,
                        ordemRecebida.nome_cliente,
                        ordemRecebida.data_entrada,
                        ordemRecebida.data_saida,
                        ordemRecebida.servicos[k].servico.nome_servico,
                        ordemRecebida.servicos[k].servico.quantidade,
                        ordemRecebida.servicos[k].servico.valor_custo,
                        ordemRecebida.servicos[k].servico.valor_venda,
                        ordemRecebida.servicos[k].servico.valor_total,
                        ordemRecebida.servicos[k].servico.desconto_valor,
                        ordemRecebida.servicos[k].servico.desconto_porcentagem,
                        ordemRecebida.servicos[k].servico.id,
                        ordemRecebida.id
                      ]
                    ]
                  }
                })
              }
            }


            // INSERIR PRODUTOS EM SUA PÁGINA
            if ("produtos" in ordemRecebida && ordemRecebida.produtos.length > 0) {
              for (let l = 0; l < ordemRecebida.produtos.length; l++) {
                await googleSheets.spreadsheets.values.append({
                  auth,
                  spreadsheetId,
                  range: `Produtos!A${2 + l}:M${2 + l}`,
                  valueInputOption: "RAW",
                  resource: {
                    values: [
                      [
                        ordemRecebida.nome_loja,
                        ordemRecebida.nome_cliente,
                        ordemRecebida.data_entrada,
                        ordemRecebida.data_saida,
                        ordemRecebida.produtos[l].produto.nome_produto,
                        ordemRecebida.produtos[l].produto.quantidade,
                        ordemRecebida.produtos[l].produto.valor_custo,
                        ordemRecebida.produtos[l].produto.valor_venda,
                        ordemRecebida.produtos[l].produto.valor_total,
                        ordemRecebida.produtos[l].produto.desconto_valor,
                        ordemRecebida.produtos[l].produto.desconto_porcentagem,
                        ordemRecebida.produtos[l].produto.produto_id,
                        ordemRecebida.id
                      ]
                    ]
                  }
                })
              }
            }


            success = true;
          } catch (error) {
            if (error.code === 429) {
              console.log(`Cota excedida, esperando ${backoffTime / 1000} segundos...`);
              await new Promise(resolve => setTimeout(resolve, backoffTime));
              backoffTime *= 2;
            } else {
              throw error;
            }
          }
        }
      }
    }
    pagina++

    if (!ordens || !ordens.meta || !ordens.meta.total_paginas) {
      totalPaginas = 0;
    } else {
      totalPaginas = ordens.meta.total_paginas;
    }
  } while (pagina <= totalPaginas)

  console.log(`Processamento de ordens unidade configurada concluído.`)
}

async function inserirVendas(nomeLoja, idLoja) {
  console.log(`Iniciando processamento de vendas unidade configurada`)
  
  let pagina = 1
  let totalPaginas = 1

  do {
    let vendasRecebidas = await fazerRequisiçao(rotaVendas, idLoja, pagina);
    if(Array.isArray(vendasRecebidas.data) && vendasRecebidas.data.length > 0){
      totalPaginas = vendasRecebidas.meta.total_paginas;
      const auth = new google.auth.GoogleAuth({
        keyFile: requiredEnv("GOOGLE_APPLICATION_CREDENTIALS"),
        scopes: "https://www.googleapis.com/auth/spreadsheets"
      })
      const client = await auth.getClient()
      const googleSheets = google.sheets({
        version: "v4",
        auth: client
      })
  
      for (let i = 0; i < vendasRecebidas.data.length; i++) {
        const venda = vendasRecebidas.data[i];
        const vendaExistente = await Venda.findOne({ idVenda: venda.id })
  
        if (!vendaExistente) {
  
          const novaVenda = new Venda({
            idVenda: venda.id
          })
          await novaVenda.save()
  
          let success = false;
          let backoffTime = 1000;
  
          const dadosVendas = [
            venda.nome_loja,
            venda.nome_cliente,
            venda.nome_vendedor,
            venda.data,
            venda.prazo_entrega,
            venda.nome_situacao,
            venda.valor_total,
            venda.desconto_valor,
            venda.desconto_porcentagem,
            venda.valor_servicos,
            venda.valor_custo,
            venda.condicao_pagamento,
            venda.data_primeira_parcela,
            venda.numero_parcelas,
            venda.nome_canal_venda,
            venda.cadastrado_em,
            venda.valor_frete,
            venda.id,
            venda.cliente_id,
            venda.vendedor_id,
            venda.situacao_id,
          ]
  
          while (!success) {
            try { 
              await googleSheets.spreadsheets.values.append({
                auth,
                spreadsheetId,
                range: `Vendas!A2`,
                valueInputOption: "RAW",
                resource: {
                  values: [
                    dadosVendas
                  ]
                }
              })
  
              if ("produtos" in venda && venda.produtos.length > 0) {
                for (let l = 0; l < venda.produtos.length; l++) {
                  await googleSheets.spreadsheets.values.append({
                    auth,
                    spreadsheetId,
                    range: `Produtos(Vendas)!A${2 + l}:M${2 + l}`,
                    valueInputOption: "RAW",
                    resource: {
                      values: [
                        [
                          venda.nome_loja,
                          venda.nome_cliente,
                          venda.data,
                          venda.prazo_entrega,
                          venda.produtos[l].produto.nome_produto,
                          venda.produtos[l].produto.quantidade,
                          venda.produtos[l].produto.valor_custo,
                          venda.produtos[l].produto.valor_venda,
                          venda.produtos[l].produto.valor_total,
                          venda.produtos[l].produto.desconto_valor,
                          venda.produtos[l].produto.desconto_porcentagem,
                          venda.produtos[l].produto.produto_id,
                          venda.id
                        ]
                      ]
                    }
                  })
                }
              }
              success = true;
            } catch (error) {
              if (error.code === 429) {
                console.log(`Cota excedida, esperando ${backoffTime / 1000} segundos...`);
                await new Promise(resolve => setTimeout(resolve, backoffTime));
                backoffTime *= 2;
              } else {
                throw error; 
              }
            }
          }
        }
      }
      
      pagina++;
    } else{
      console.log(`Processamento de vendas unidade configurada concluído.`)
      return
    }
    
  } while (pagina <= totalPaginas)

  console.log(`Processamento de vendas unidade configurada concluído.`)
}

async function procurarIDNaPlanilha(idProcurado, paginaPlanilha, notacao) {
  const auth = new google.auth.GoogleAuth({
    keyFile: requiredEnv("GOOGLE_APPLICATION_CREDENTIALS"),
    scopes: "https://www.googleapis.com/auth/spreadsheets"
  })
  const client = await auth.getClient()
  const googleSheets = google.sheets({
    version: "v4",
    auth: client
  })

  const range = `${paginaPlanilha}!${notacao}`; 

  try {
    const response = await googleSheets.spreadsheets.values.get({
      auth,
      spreadsheetId,
      range: range,
    });

    const values = response.data.values;

    for (let i = 0; i < values.length; i++) {
      const row = values[i];
      const idNaLinha = row[0];

      if (idNaLinha === idProcurado) {
        return i + 2;
      }
    }

    console.log("Registro não encontrado na planilha.");
    return null; 

  } catch (err) {
    console.error('Erro ao buscar valor na planilha');
    throw err;
  }
}

async function verificaçaoOrdens() {
  console.log("Iniciando verificações de ordens")
  let backoffTime = 1000;
  let success = false
  const auth = new google.auth.GoogleAuth({
    keyFile: requiredEnv("GOOGLE_APPLICATION_CREDENTIALS"),
    scopes: "https://www.googleapis.com/auth/spreadsheets"
  })
  const client = await auth.getClient()
  const googleSheets = google.sheets({
    version: "v4",
    auth: client
  })
  const cellSelector = [
    "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M",
    "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
    "AA", "AB", "AC", "AD", "AE", "AF", "AG", "AH", "AI", "AJ"
  ];

  let pagina = 1
  let totalPaginasUnitA = 1
  let totalPaginasUnitB = 1

  const respostaApiUnitA = await fazerRequisiçao(rotaOrdens, idUnitA, pagina)
  const respostaApiUnitB = await fazerRequisiçao(rotaOrdens, idUnitB, pagina)
  const dadosUnitA = respostaApiUnitA.data
  const dadosUnitB = respostaApiUnitB.data
  let todosOsDados = [...dadosUnitA, ...dadosUnitB]

  let idsOrdensUnitA = respostaApiUnitA.data.map(ordem => ordem.id)
  let idsOrdensUnitB = respostaApiUnitB.data.map(ordem => ordem.id)
  let todosOsIds = [...idsOrdensUnitA, ...idsOrdensUnitB]

  totalPaginasUnitA = respostaApiUnitA.meta.total_paginas
  totalPaginasUnitB = respostaApiUnitB.meta.total_paginas

  let novaRespostaUnitA;
  let novaRespostaUnitB;
  // REQUISITAR TODOS OS DADOS EM CASO DE MAIS DE UMA PÁGINA
  if (totalPaginasUnitA > 1) {
    for (let i = 1; i < totalPaginasUnitA; i++) {
      novaRespostaUnitA = await fazerRequisiçao(rotaOrdens, idUnitA, 1 + i)
      const novosIdsUnitA = novaRespostaUnitA.data.map(ordemUnitA => ordemUnitA.id)
      todosOsDados = [...todosOsDados, ...novaRespostaUnitA.data]
      todosOsIds.push(novosIdsUnitA)

    }

    todosOsIds = todosOsIds.flat()
  }
  if (totalPaginasUnitB > 1) {
    for (let i = 1; i < totalPaginasUnitB; i++) {
      novaRespostaUnitB = await fazerRequisiçao(rotaOrdens, idUnitB, 1 + i)
      const novosIdsUnitB = novaRespostaUnitB.data.map(ordemUnitB => ordemUnitB.id)

      todosOsDados = [...todosOsDados, ...novaRespostaUnitA.data]

      todosOsIds.push(novosIdsUnitB)

    }

    todosOsIds = todosOsIds.flat()
  }

  let lastIndex = 0; //Evita reset de loop de verificação quando a cota do google é excedida

  while(!success){
    try {
      const idsExcluidos = await Ordem.find({ idOrdem: { $nin: todosOsIds } });
  
      // EXCLUIR LINHAS BASEADO NA RESPOSTA DA API
      for (const numeroIdExcluido of idsExcluidos) {
        const stringIdExcluido = numeroIdExcluido.idOrdem.toString()
        await Ordem.deleteOne({ idOrdem: numeroIdExcluido.idOrdem });
  
        const linhaOrdens = await procurarIDNaPlanilha(stringIdExcluido, "Ordens", rangeIdMain);
        const linhaServicos = await procurarIDNaPlanilha(stringIdExcluido, "Serviços", rangeIdOutras)
        const linhaProdutos = await procurarIDNaPlanilha(stringIdExcluido, "Produtos", rangeIdOutras)
  
        if (linhaOrdens) {
          await googleSheets.spreadsheets.batchUpdate({
            auth,
            spreadsheetId,
            resource: {
              requests: [{
                deleteDimension: {
                  range: {
                    sheetId: 0,
                    dimension: "ROWS",
                    startIndex: linhaOrdens - 1, // Subtrai 1 para ajustar ao índice da API
                    endIndex: linhaOrdens,
                  },
                },
              }],
            },
          });
  
          console.log(`Linha do registro excluída.`);
        } else {
          console.log(`Linha do registro não encontrada na planilha.`);
        }
  
        if (linhaServicos) {
          await googleSheets.spreadsheets.batchUpdate({
            auth,
            spreadsheetId,
            resource: {
              requests: [{
                deleteDimension: {
                  range: {
                    sheetId: 0,
                    dimension: "ROWS",
                    startIndex: linhaServicos - 1, // Subtrai 1 para ajustar ao índice da API
                    endIndex: linhaServicos,
                  },
                },
              }],
            },
          })
          console.log(`Linha do registro excluída.`);
        } else {
          console.log(`Linha do registro não encontrada na planilha.`);
        }
  
        if (linhaProdutos) {
          await googleSheets.spreadsheets.batchUpdate({
            auth,
            spreadsheetId,
            resource: {
              requests: [{
                deleteDimension: {
                  range: {
                    sheetId: 0,
                    dimension: "ROWS",
                    startIndex: linhaProdutos - 1, // Subtrai 1 para ajustar ao índice da API
                    endIndex: linhaProdutos,
                  },
                },
              }],
            },
          })
          console.log(`Linha do registro excluída.`);
        } else {
          console.log(`Linha do registro não encontrada na planilha.`);
        }
      }
  
      // VERIFICAÇÃO GERAL
      for ( lastIndex; lastIndex < todosOsIds.length; lastIndex++) {

        let i = lastIndex

        // ----------------- COMEÇO TRATAMENTO DE DADOS RECEBIDOS -----------------
        let dadosGerais = []
        if(todosOsDados[i]){
          dadosGerais = [
            todosOsDados[i].nome_loja,
            todosOsDados[i].nome_cliente,
            todosOsDados[i].nome_vendedor,
            todosOsDados[i].nome_tecnico,
            todosOsDados[i].data_entrada,
            todosOsDados[i].data_saida,
            todosOsDados[i].nome_situacao,
            todosOsDados[i].valor_total,
            todosOsDados[i].valor_servicos,
            todosOsDados[i].valor_produtos,
            todosOsDados[i].valor_custo,
            todosOsDados[i].desconto_valor,
            todosOsDados[i].desconto_porcentagem,
            todosOsDados[i].valor_frete,
            todosOsDados[i].nome_transportadora,
            todosOsDados[i].condicao_pagamento,
            todosOsDados[i].numero_parcelas,
            todosOsDados[i].data_primeira_parcela,
            todosOsDados[i].situacao_financeiro,
            todosOsDados[i].intervalo_dias,
            todosOsDados[i].situacao_estoque,
            todosOsDados[i].nome_canal_venda,
            todosOsDados[i].nome_centro_custo,
            todosOsDados[i].cadastrado_em,
            todosOsDados[i].modificado_em
          ]
        }

        let todosEquipamentos = [];
        if (todosOsDados[i] && todosOsDados[i].equipamentos && todosOsDados[i].equipamentos.length > 0){
          for (let x = 0; x < todosOsDados[i].equipamentos.length; x++) {
            const filtroEquipamento = [
              todosOsDados[i].equipamentos[x].equipamento.equipamento,
              todosOsDados[i].equipamentos[x].equipamento.marca,
              todosOsDados[i].equipamentos[x].equipamento.modelo,
              todosOsDados[i].equipamentos[x].equipamento.serie
            ]
    
            todosEquipamentos.push(filtroEquipamento)
          }
        }
        const equipamento = todosEquipamentos.flat()
  
        const ids = [
          todosOsDados[i].id,
          todosOsDados[i].cliente_id,
          todosOsDados[i].vendedor_id,
          todosOsDados[i].tecnico_id,
          todosOsDados[i].situacao_id,
          todosOsDados[i].transportadora_id,
          todosOsDados[i].centro_custo_id
        ]
        // TODOS OS DADOS DA PÁGINA ORDENS
        const dadosFiltradosOrdens = [...dadosGerais, ...equipamento, ...ids]
  
        // FILTRAR DADOS DE SERVICOS
        let idServicoPresente = false
        let dadosFiltradosServicos = []
        if ("servicos" in todosOsDados[i] && todosOsDados[i].servicos.length > 0) {
          for (let k = 0; k < todosOsDados[i].servicos.length; k++) {
            dadosServiço = [
              todosOsDados[i].nome_loja,
              todosOsDados[i].nome_cliente,
              todosOsDados[i].data_entrada,
              todosOsDados[i].data_saida,
              todosOsDados[i].servicos[k].servico.nome_servico,
              todosOsDados[i].servicos[k].servico.quantidade,
              todosOsDados[i].servicos[k].servico.valor_custo,
              todosOsDados[i].servicos[k].servico.valor_venda,
              todosOsDados[i].servicos[k].servico.valor_total,
              todosOsDados[i].servicos[k].servico.desconto_valor,
              todosOsDados[i].servicos[k].servico.desconto_porcentagem,
              todosOsDados[i].servicos[k].servico.id,
              todosOsDados[i].id
            ]

            dadosFiltradosServicos.push(dadosServiço)
          }
          idServicoPresente = true
        }
  
        // FILTRAR DADOS PRODUTOS
        let idProdutoPresente = false
        let dadosFiltradosProdutos = []
        if ("produtos" in todosOsDados[i] && todosOsDados[i].produtos.length > 0) {
          for (let m = 0; m < todosOsDados[i].produtos.length; m++) {
            dadosProduto = [
              todosOsDados[i].nome_loja,
              todosOsDados[i].nome_cliente,
              todosOsDados[i].data_entrada,
              todosOsDados[i].data_saida,
              todosOsDados[i].produtos[m].produto.nome_produto,
              todosOsDados[i].produtos[m].produto.quantidade,
              todosOsDados[i].produtos[m].produto.valor_custo,
              todosOsDados[i].produtos[m].produto.valor_venda,
              todosOsDados[i].produtos[m].produto.valor_total,
              todosOsDados[i].produtos[m].produto.desconto_valor,
              todosOsDados[i].produtos[m].produto.desconto_porcentagem,
              todosOsDados[i].produtos[m].produto.produto_id,
              todosOsDados[i].id
            ]

            dadosFiltradosProdutos.push(dadosProduto)

          }
          idProdutoPresente = true
        }
  
        const idAtual = todosOsDados[i].id
  
        // ----------------- FIM DO TRATAMENTO DE DADOS -----------------
  
  
        // Verificar página ORDENS
        const indexLinhaOrdens = await procurarIDNaPlanilha(idAtual, "Ordens", rangeIdMain)
        if(indexLinhaOrdens !== null && indexLinhaOrdens !== undefined){
          const rowPlanilhaOrdens = await googleSheets.spreadsheets.values.get({
            auth,
            spreadsheetId,
            range: `Ordens!A${indexLinhaOrdens}:AJ${indexLinhaOrdens}`
          })
          if(rowPlanilhaOrdens){
            const valoresLinhaOrdens = rowPlanilhaOrdens.data.values[0]
            if(valoresLinhaOrdens){
                    
              for (let j = 0; j < 36; j++) {
                const valoresLinha = valoresLinhaOrdens
                const dadosOrdens = dadosFiltradosOrdens[j];
                const valorCelula = valoresLinha[j] 
                if (valorCelula !== dadosOrdens) {
                  await googleSheets.spreadsheets.values.update({
                    auth,
                    spreadsheetId,
                    range: `Ordens!${cellSelector[j]}${indexLinhaOrdens}:${cellSelector[j]}${indexLinhaOrdens}`,
                    valueInputOption: "RAW",
                    resource: {
                      values: [
                        [dadosOrdens]
                      ],
                    },
                  });
                }
              }
            }
          }
          
        }

        // // Verificar página SERVIÇOS
        if(idServicoPresente){
          
          if(todosOsDados[i].servicos.length > 1){
            
            for(let j = 0; j < todosOsDados[i].servicos.length; j++){

              let idServico = todosOsDados[i].servicos[j].servico.id

              const indexLinhaServicos = await procurarIDNaPlanilha(idServico, "Serviços", "L2:L")

              if(indexLinhaServicos){
                
                const rowPlanilhaServicos = await googleSheets.spreadsheets.values.get({
                  auth,
                  spreadsheetId,
                  range: `Serviços!A${indexLinhaServicos}:M${indexLinhaServicos}`
                })

                if(rowPlanilhaServicos){
                  for(let a = 0; a < 13; a++){
                    let valorLinha = rowPlanilhaServicos.data.values[0]
                    let valorCelula = valorLinha[a]
                    let dadoRecente = dadosFiltradosServicos[j][a]

                    if(valorCelula && dadoRecente){
                      if (valorCelula !== dadoRecente) {
                        await googleSheets.spreadsheets.values.update({
                          auth,
                          spreadsheetId,
                          range: `Serviços!${cellSelector[a]}${indexLinhaServicos}`,
                          valueInputOption: "RAW",
                          resource: {
                            values: [
                              [dadoRecente]
                            ],
                          },
                        });
                      }
                    }
                  }

                }
              }   
            }
          } else {
            let idServico = todosOsDados[i].servicos[0].servico.id

            const indexLinhaServicos = await procurarIDNaPlanilha(idServico, "Serviços", "L2:L")
            if(indexLinhaServicos){

              const rowPlanilhaServicos = await googleSheets.spreadsheets.values.get({
                auth,
                spreadsheetId,
                range: `Serviços!A${indexLinhaServicos}:M${indexLinhaServicos}`
              })
              if(rowPlanilhaServicos){            

                for(let a = 0; a < 13; a++){
                  let valoresLinhaServicos = rowPlanilhaServicos.data.values[0]
                  let valorCelula = valoresLinhaServicos[a]
                  let dadoRecente = dadosFiltradosServicos[0][a]

                  if (valorCelula !== dadoRecente) {
                    await googleSheets.spreadsheets.values.update({
                      auth,
                      spreadsheetId,
                      range: `Serviços!${cellSelector[a]}${indexLinhaServicos}`,
                      valueInputOption: "RAW",
                      resource: {
                        values: [
                          [dadoRecente]
                        ],
                      },
                    });
                  }
                }
              }
            }
          }
          
        }

        // Verificar página PRODUTOS
        const quantidadeOcorrencias = async(idProcurado) => {
          const idsProdutos = await googleSheets.spreadsheets.values.get({
            auth,
            spreadsheetId,
            range: "Produtos!M2:M"
          })
          const values = idsProdutos.data.values
          const ocorrencias = []

          for(let b = 0; b < values.length; b++){
            const row = values[b]
            const idNaLinha = row[0]

            if(idNaLinha === idProcurado){
              ocorrencias.push(b + 2)
            }
          }
          if(ocorrencias.length > 0){
            
            return ocorrencias;
          } else{
            
            return null
          }
        }
        if(idProdutoPresente){
          const resultado = await quantidadeOcorrencias(idAtual)
          if(resultado && resultado.length > 0){
            if(resultado.length > 1){
              for(let b = 0; b < resultado.length; b++){
                const linhaId = resultado[b]
                const rowPlanilhaProdutos = await googleSheets.spreadsheets.values.get({
                  auth,
                  spreadsheetId,
                  range: `Produtos!A${linhaId}:M${linhaId}`
                })
                if(rowPlanilhaProdutos){
                  const valoresLinha = rowPlanilhaProdutos.data.values[0]
                  for(let a = 0; a < 13; a++){
                    const valorCelula = valoresLinha[a]
                    const dadoRecente = dadosFiltradosProdutos[b][a]
                    if(valorCelula !== dadoRecente){
                      await googleSheets.spreadsheets.values.update({
                        auth,
                        spreadsheetId,
                        range: `Produtos!${cellSelector[a]}${linhaId}`,
                        valueInputOption: "RAW",
                        resource: {
                          values: [
                            [dadoRecente]
                          ],
                        },
                      });
                    }
                  }
                }
              }
            } else {
              const linhaId = resultado[0]
              const rowPlanilhaProdutos = await googleSheets.spreadsheets.values.get({
                auth,
                spreadsheetId,
                range: `Produtos!A${linhaId}:M${linhaId}`
              })
              if(rowPlanilhaProdutos){
                const valoresLinha = rowPlanilhaProdutos.data.values[0]
                for(let a = 0; a < 13; a++){
                  const valorCelula = valoresLinha[a]
                  const dadoRecente = dadosFiltradosProdutos[0][a]

                  if(valorCelula !== dadoRecente){
                    await googleSheets.spreadsheets.values.update({
                      auth,
                      spreadsheetId,
                      range: `Produtos!${cellSelector[a]}${linhaId}`,
                      valueInputOption: "RAW",
                      resource: {
                        values: [
                          [dadoRecente]
                        ],
                      },
                    });
                  }
                }
              }
            }
          }
        }
      }
      lastIndex = 0
      console.log("Verificações de ordens concluídas")
      success = true;
    } catch (error) {
      if (error.code === 429) {
        console.log(`Cota excedida, esperando ${backoffTime / 1000} segundos...`);
        await new Promise(resolve => setTimeout(resolve, backoffTime));
        backoffTime *= 2; // Dobra o tempo de espera para a próxima tentativa
        if(backoffTime > 60000){
          backoffTime = 20000
        }

      } else {
        throw error; // Lança outros erros para evitar loops infinitos
      }
    }
  }
}

async function verificaçaoVendas(){
  console.log("Iniciando verificações de vendas")
  let backoffTime = 1000;
  let success = false
  const auth = new google.auth.GoogleAuth({
    keyFile: requiredEnv("GOOGLE_APPLICATION_CREDENTIALS"),
    scopes: "https://www.googleapis.com/auth/spreadsheets"
  })
  const client = await auth.getClient()
  const googleSheets = google.sheets({
    version: "v4",
    auth: client
  })
  const cellSelector = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U"];

  let pagina = 1
  let totalPaginasUnitA = 1
  let totalPaginasUnitB = 1
  let dadosUnitA;
  let dadosUnitB;
  let todosOsDados;
  let todosOsIds;

  const respostaApiUnitA = await fazerRequisiçao(rotaVendas, idUnitA, pagina)
  const respostaApiUnitB = await fazerRequisiçao(rotaVendas, idUnitB, pagina)

  if (!Array.isArray(respostaApiUnitA.data) || respostaApiUnitA.data.length === 0){
    console.log("Resposta UnitA vazia/inválida")
  } else{
    dadosUnitA = respostaApiUnitA.data
  }

  if (!Array.isArray(respostaApiUnitB.data) || respostaApiUnitB.data.length === 0){
    console.log("Resposta UnitB vazia/inválida")
  } else{
    dadosUnitB = respostaApiUnitB.data
  }
  
  if(Array.isArray(dadosUnitA) && Array.isArray(dadosUnitB)){
    todosOsDados = [...dadosUnitA, ...dadosUnitB]
  } else if(Array.isArray(dadosUnitA) && !Array.isArray(dadosUnitB)){
    todosOsDados = [...dadosUnitA]
  } else if(!Array.isArray(dadosUnitA) && Array.isArray(dadosUnitB)){
    todosOsDados = [...dadosUnitB]
  }

  if(Array.isArray(todosOsDados)){
    todosOsIds = todosOsDados.map(venda => venda.id)
  }

  totalPaginasUnitA = respostaApiUnitA.meta.total_paginas
  totalPaginasUnitB = respostaApiUnitB.meta.total_paginas

  let novaRespostaUnitA;
  let novaRespostaUnitB;
  // REQUISITAR TODOS OS DADOS EM CASO DE MAIS DE UMA PÁGINA
  if (totalPaginasUnitA > 1) {
    for (let i = 1; i < totalPaginasUnitA; i++) {
      novaRespostaUnitA = await fazerRequisiçao(rotaVendas, idUnitA, 1 + i)
      const novosIdsUnitA = novaRespostaUnitA.data.map(vendaUnitA => vendaUnitA.id)
      todosOsDados = [...todosOsDados, ...novaRespostaUnitA.data]
      todosOsIds.push(novosIdsUnitA)
    }

    todosOsIds = todosOsIds.flat()
  }
  if (totalPaginasUnitB > 1) {
    for (let i = 1; i < totalPaginasUnitB; i++) {
      novaRespostaUnitB = await fazerRequisiçao(rotaVendas, idUnitB, 1 + i)
      const novosIdsUnitB = novaRespostaUnitB.data.map(vendaUnitB => vendaUnitB.id)

      todosOsDados = [...todosOsDados, ...novaRespostaUnitA.data]

      todosOsIds.push(novosIdsUnitB)

    }

    todosOsIds = todosOsIds.flat()
  }
  let lastIndex = 0; //Evita reset de loop de verificação quando a cota do google é excedida

  while(!success){
    try {
      const idsExcluidos = await Venda.find({ idVenda: { $nin: todosOsIds } });
      // EXCLUIR LINHAS BASEADO NA RESPOSTA DA API
      if(idsExcluidos){
        for (const numeroIdExcluido of idsExcluidos) {
          const stringIdExcluido = numeroIdExcluido.idVenda.toString()
          await Venda.deleteOne({ idVenda: numeroIdExcluido.idVenda });
    
          const linhaVendas = await procurarIDNaPlanilha(stringIdExcluido, "Vendas", rangeIdMain);
    
          if (linhaVendas) {
            await googleSheets.spreadsheets.batchUpdate({
              auth,
              spreadsheetId,
              resource: {
                requests: [{
                  deleteDimension: {
                    range: {
                      sheetId: 0,
                      dimension: "ROWS",
                      startIndex: linhaVendas - 1, // Subtrai 1 para ajustar ao índice da API
                      endIndex: linhaVendas,
                    },
                  },
                }],
              },
            });
    
            console.log(`Linha do registro excluída.`);
          } else {
            console.log(`Linha do registro não encontrada na planilha.`);
          }
        }
      }
  
      // VERIFICAÇÃO GERAL
      for ( lastIndex; lastIndex < todosOsIds.length; lastIndex++) {

        let i = lastIndex

        // TRATAR DADOS RECEBIDOS
        let dadosGerais = []
        if(todosOsDados[i]){
          dadosGerais = [
            todosOsDados[i].nome_loja,
            todosOsDados[i].nome_cliente,
            todosOsDados[i].nome_vendedor,
            todosOsDados[i].data,
            todosOsDados[i].prazo_entrega,
            todosOsDados[i].nome_situacao,
            todosOsDados[i].valor_total,
            todosOsDados[i].desconto_valor,
            todosOsDados[i].desconto_porcentagem,
            todosOsDados[i].valor_servicos,
            todosOsDados[i].valor_custo,
            todosOsDados[i].condicao_pagamento,
            todosOsDados[i].data_primeira_parcela,
            todosOsDados[i].numero_parcelas,
            todosOsDados[i].nome_canal_venda,
            todosOsDados[i].cadastrado_em,
            todosOsDados[i].valor_frete,
            todosOsDados[i].id,
            todosOsDados[i].cliente_id,
            todosOsDados[i].vendedor_id,
            todosOsDados[i].situacao_id,
          ]
        }

        // FILTRAR DADOS PRODUTOS
        let idProdutoPresente = false
        let dadosFiltradosProdutos = []
        if ("produtos" in todosOsDados[i] && todosOsDados[i].produtos.length > 0) {
          for (let m = 0; m < todosOsDados[i].produtos.length; m++) {
            dadosProduto = [
              todosOsDados[i].nome_loja,
              todosOsDados[i].nome_cliente,
              todosOsDados[i].data,
              todosOsDados[i].prazo_entrega,
              todosOsDados[i].produtos[m].produto.nome_produto,
              todosOsDados[i].produtos[m].produto.quantidade,
              todosOsDados[i].produtos[m].produto.valor_custo,
              todosOsDados[i].produtos[m].produto.valor_venda,
              todosOsDados[i].produtos[m].produto.valor_total,
              todosOsDados[i].produtos[m].produto.desconto_valor,
              todosOsDados[i].produtos[m].produto.desconto_porcentagem,
              todosOsDados[i].produtos[m].produto.produto_id,
              todosOsDados[i].id
            ]

            dadosFiltradosProdutos.push(dadosProduto)

          }
          idProdutoPresente = true
        }
  
        const idAtual = todosOsDados[i].id  
  

        // Verificar página VENDAS
        const indexLinha = await procurarIDNaPlanilha(idAtual, "Vendas", "S2:S")
        if(indexLinha){
          const rowPlanilhaVendas = await googleSheets.spreadsheets.values.get({
            auth,
            spreadsheetId,
            range: `Vendas!A${indexLinha}:V${indexLinha}`
          })
          if(rowPlanilhaVendas){
            const valoresLinha = rowPlanilhaVendas.data.values[0]
            for(let j = 0; j < 22; j++){
              const valorCelula = valoresLinha[j]
              const dadoRecente = dadosGerais[j]
              if(valorCelula !== dadoRecente){
                await googleSheets.spreadsheets.values.update({
                  auth,
                  spreadsheetId,
                  range: `Vendas!${cellSelector[j]}${indexLinha}`,
                  valueInputOption: "RAW",
                  resource: {
                    values: [
                      [dadoRecente]
                    ],
                  },
                });
              }
            }
          }
        }

        // Verificar página PRODUTOS
        const quantidadeOcorrencias = async(idProcurado) => {
          const idsProdutos = await googleSheets.spreadsheets.values.get({
            auth,
            spreadsheetId,
            range: "Produtos(Vendas)!L2:L"
          })
          const values = idsProdutos.data.values
          const ocorrencias = []

          for(let b = 0; b < values.length; b++){
            const row = values[b]
            const idNaLinha = row[0]

            if(idNaLinha === idProcurado){
              ocorrencias.push(b + 2)
            }
          }
          if(ocorrencias.length > 0){
            return ocorrencias;
          } else{
            return null
          }
        }
        if(idProdutoPresente){
          const resultado = await quantidadeOcorrencias(idAtual)
          
          if(resultado && resultado.length > 0){
            if(resultado.length > 1){
              for(let b = 0; b < resultado.length; b++){
                const linhaId = resultado[b]
                const rowPlanilhaProdutos = await googleSheets.spreadsheets.values.get({
                  auth,
                  spreadsheetId,
                  range: `Produtos(Vendas)!A${linhaId}:M${linhaId}`
                })
                if(rowPlanilhaProdutos){
                  const valoresLinha = rowPlanilhaProdutos.data.values[0]
                  for(let a = 0; a < 13; a++){
                    const valorCelula = valoresLinha[a]
                    const dadoRecente = dadosFiltradosProdutos[b][a]
                    
                    if(valorCelula !== dadoRecente){
                      await googleSheets.spreadsheets.values.update({
                        auth,
                        spreadsheetId,
                        range: `Produtos(Vendas)!${cellSelector[a]}${linhaId}`,
                        valueInputOption: "RAW",
                        resource: {
                          values: [
                            [dadoRecente]
                          ],
                        },
                      });
                    }
                  }
                }
              }
            } else {
              const linhaId = resultado[0]
              const rowPlanilhaProdutos = await googleSheets.spreadsheets.values.get({
                auth,
                spreadsheetId,
                range: `Produtos(Vendas)!A${linhaId}:M${linhaId}`
              })
              if(rowPlanilhaProdutos){
                const valoresLinha = rowPlanilhaProdutos.data.values[0]
                for(let a = 0; a < 13; a++){
                  const valorCelula = valoresLinha[a]
                  const dadoRecente = dadosFiltradosProdutos[0][a]
                  
                  if(valorCelula[a] !== dadoRecente){
                    await googleSheets.spreadsheets.values.update({
                      auth,
                      spreadsheetId,
                      range: `Produtos(Vendas)!${cellSelector[a]}${linhaId}`,
                      valueInputOption: "RAW",
                      resource: {
                        values: [
                          [dadoRecente]
                        ],
                      },
                    });
                  }
                }
              }
            }
          }
        }

      }
      lastIndex = 0
      console.log("Verificações de vendas concluídas")
      success = true;
    } catch (error) {
      if (error.code === 429) {
        console.log(`Cota excedida, esperando ${backoffTime / 1000} segundos...`);
        await new Promise(resolve => setTimeout(resolve, backoffTime));
        backoffTime *= 2; 
        if(backoffTime > 60000){
          backoffTime = 20000
        }

      } else {
        throw error; 
      }
    }
  }
}

async function main() {
  await inserirOrdens(unitA, idUnitA)
  await inserirOrdens(unitB, idUnitB)
  await inserirVendas(unitA, idUnitA)
  await inserirVendas(unitB, idUnitB)
}

main()


cron.schedule('0 19 * * *', async () => {
  console.log("Verificações às 19:00 sendo executadas")
  await verificaçaoOrdens()
  await verificaçaoVendas()
});

setInterval(main, 3*60*1000)
