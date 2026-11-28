# Controle do navegador Android pelo Code Bridge

## Escopo inicial

O navegador roda no Poco X6 Pro, e o Termux usa o ADB sem fio local já pareado. O worker só deve aceitar ações tipadas e limitadas; não deve receber shell livre nem abrir uma porta pública no celular.

A inspeção tenta ler o texto do corpo da aba visível via Chrome DevTools Protocol local (até 12 mil caracteres) e usa a árvore de acessibilidade como fallback, com até 100 rótulos e limites. `android.browser.read` abre uma URL HTTP(S) explícita, espera por conteúdo visível por no máximo 60 segundos sem evolução e, na mesma tarefa, tenta trazer o app fixo do ChatGPT (`com.openai.chatgpt`) para primeiro plano e verifica o retorno. O resultado informa `returned_to_chatgpt`; timeout ou falha no retorno ficam registrados como falha, sem repetir a navegação automaticamente. `android.app.return_chatgpt` permite voltar ao ChatGPT a partir de outro app sem aceitar nome de pacote do solicitante. As ações separadas de abrir, voltar, rolar e tocar continuam disponíveis para fluxos controlados; o retorno automático por inatividade da sessão é coberto pelo fluxo `read`. Captura de tela continua desabilitada. `android.browser.input` permite inserir texto limitado e uma tecla de uma lista fechada (Enter, Tab, Escape, Backspace/Delete, setas, Home/End, PageUp/PageDown e espaço) na única aba Chrome visível; a ação lê o resultado e tenta retornar ao ChatGPT. Não registrar o texto digitado no resultado. Confirmação específica continua necessária antes de transmitir dados sensíveis, enviar formulários, autenticar, comprar, pagar ou excluir. `android.termux.run_amaro` é uma ação de teste fechada: abre Termux, confirma que a janela ativa é o Termux e que o terminal está visível sem diálogo, digita somente `Amaro`, pressiona Enter, lê apenas o texto acessível após essa palavra (se disponível) e tenta voltar ao ChatGPT. Não há payload para shell livre. Digitação e captura de tela arbitrárias permanecem desabilitadas. Toques só devem ser pedidos para uma ação específica aprovada pelo proprietário; não usar para concluir compra, pagamento, envio, autenticação ou exclusão sem confirmação específica. A leitura envia até 12 mil caracteres visíveis ao resultado da tarefa no Supabase; páginas com dados pessoais não devem ser inspecionadas sem autorização explícita.

## Restrições de rede e dispositivo

- Descobrir o dispositivo usando `adb devices -l`; não fixar a porta dinâmica de depuração sem fio.
- Exigir exatamente um dispositivo conectado ou falhar com indicação de ambiguidade.
- Confirmar o modelo esperado antes de agir, e nunca assumir que um IP privado identifica por si só o aparelho.
- Usar ADB local no Termux; não expor a porta ADB na internet nem criar túnel público.
- Invocar `adb` com `spawn` e `shell:false`, argumentos validados, timeout e limite de saída.
- Preservar inalterados os fluxos específicos do BYD e os recibos de ações incertas.

## Interface

Os payloads devem usar `execution_mode: "command"` e um objeto estruturado com nomes de ação fechados. URLs precisam ser HTTP(S), limitadas em tamanho, sem usuário/senha embutidos e abertas explicitamente no Chrome. Não aceitar comando Android arbitrário, nome de pacote fornecido pelo solicitante, caminho de arquivo, script shell ou flags livres.

## Evidência e ativação

A validação em CI cobre apenas o contrato e processos simulados. A validação E2E precisa confirmar no Poco que o worker encontra o ADB, lê o estado do navegador e abre uma URL de teste. Publicar código não o ativa: o slot de produção só deve ser atualizado depois da revisão e dos checks; em seguida, verificar SHA, saúde e PID do worker antes de tarefas de navegador.

A leitura textual é limitada a 12 mil caracteres por tarefa e fica no resultado correspondente da fila para atender ao pedido do proprietário; não são capturadas imagens. O retorno ao ChatGPT é verificado no mesmo dispositivo antes de declarar sucesso. O caminho só pode abrir Chrome com URL validada e só pode retornar ao pacote fixo do ChatGPT; ele não aceita pacote arbitrário.


## Entrada controlada e teste do Termux

O payload `android.browser.input` aceita `text` com até 4.000 caracteres sem controles e/ou uma tecla permitida. A ação opera apenas na aba Chrome visível, coleta o texto atual da página e tenta retornar ao ChatGPT no mesmo dispositivo. `android.termux.run_amaro` é um caso fixo, sem parâmetro de texto ou comando; a saída só é incluída se o Termux a expuser na árvore de acessibilidade. Antes de digitar, confirma o app ativo e exige uma superfície TerminalView visível sem diálogo. Se o resultado não estiver acessível, a tarefa falha explicitamente, mas ainda tenta voltar e registra `returned_to_chatgpt`.

