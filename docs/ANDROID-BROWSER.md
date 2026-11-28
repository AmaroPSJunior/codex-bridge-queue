# Controle do navegador Android pelo Code Bridge

## Escopo inicial

O navegador roda no Poco X6 Pro, e o Termux usa o ADB sem fio local já pareado. O worker só deve aceitar ações tipadas e limitadas; não deve receber shell livre nem abrir uma porta pública no celular.

A primeira versão deve permitir consultar o estado do aparelho/navegador e abrir uma URL HTTP(S) explícita no Chrome. Ações de toque, texto, captura visual e envio de conteúdo para fora do aparelho precisam de contratos próprios e validação antes de serem habilitadas. O acesso não deve incluir operações de compra, pagamento, envio de formulários, autenticação ou exclusão sem uma solicitação específica do proprietário.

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

Capturas de tela ou texto de página podem conter dados pessoais. Não devem ser persistidos na fila sem uma política explícita de minimização e retenção. A versão inicial não transmite conteúdo visual do celular ao ChatGPT.
