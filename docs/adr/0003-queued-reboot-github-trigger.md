# ADR 0003: recovery tipado da fila disparado pelo GitHub

- **Status:** proposto
- **Data:** 2026-11-28

## Contexto

O restart cooperativo do worker não baixa nem valida a versão mais nova. Atualizações que exigem novo runtime precisam executar o recovery A/B `bridge reboot`, sem permitir shell arbitrário na fila e sem interromper tarefas/recibos pendentes.

## Decisão

Adicionar somente o envelope tipado `{"bridge_control":"reboot"}`. O worker publica e confirma o pedido; o supervisor aguarda o handshake de drenagem, a saída observada do worker e o estado livre de recibos/workspace; então inicia `bridge-reboot` em processo independente. O recovery atualiza a `main`, testa o slot inativo, promove e verifica saúde.

Um workflow de GitHub Actions com filtro de arquivos de runtime cria uma tarefa idempotente na fila quando uma mudança desse tipo chega à `main`. Ele usa o segredo de repositório `CODEX_BRIDGE_SUPABASE_SERVICE_ROLE_KEY`; nenhuma credencial é armazenada no código. Não há auto-check ou auto-reboot periódico no Termux.

## Consequências

- O GitHub decide quando a mudança exige ativação e solicita o reboot pela fila.
- O worker não atualiza nem mata a si próprio.
- CI valida o código; o Termux ainda precisa validar o recovery A/B real.
- O resultado da tarefa confirma o pedido, não a conclusão do recovery. A versão/saúde deve ser verificada após a retomada.
