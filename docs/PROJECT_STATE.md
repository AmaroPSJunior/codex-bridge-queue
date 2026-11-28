# Estado atual do projeto

> Snapshot operacional. Deve ser verificado contra GitHub/CI/runtime antes de ser tratado como estado presente.

- **Última verificação:** 2026-11-28
- **Branch canônica:** `main`
- **Recovery A/B:** validado em Termux real
- **Estado observado:** `healthy`
- **Slot validado:** A
- **Worker validado:** uma única geração
- **Recovery UX:** `bridge-reboot` com barra dinâmica por marcos e tempo decorrido
- **Próxima frente:** validar no Poco a entrada controlada no Chrome/Termux e confirmar o retorno automático ao ChatGPT

## Evidência do marco de recovery

A validação real após a promoção A/B reportou `phase: healthy`, um supervisor e um worker no slot ativo, sem `control-bootstrap.py` legado ativo. O processo legado de `codex-bridge-main` terminou durante a drenagem.

O SHA implantado nessa validação foi `218cb2fd3a6c74489677517d61c8fe3c0fac1af7`.

## O que está estável

- recuperação independente do checkout ativo;
- slots A/B com promoção após testes;
- lock global do worker;
- drenagem de gerações legadas conhecidas;
- rollback/fail-closed em falha de saúde;
- GitHub Actions como validação padrão de desenvolvimento.

## Pendências conhecidas

- Reboot remoto em preparação: instrução `bridge_control=reboot` e workflow de notificação para mudanças de runtime na `main`. Ainda requer CI, segredo `CODEX_BRIDGE_SUPABASE_SERVICE_ROLE_KEY` no GitHub e E2E no Poco.

- PR #69 (`b8088e5`) integrou a retomada após falha e a leitura de página com retorno ao ChatGPT em até 60 segundos sem progresso. A CI passou; ainda falta ativar a versão no Poco e validar no Android.
- O worker observado no Termux permaneceu vivo, mas não reivindicou a tarefa de navegador depois da falha anterior; a tentativa parada foi cancelada. A ativação da correção requer reinício A/B controlado (`bridge reboot`) antes de novas tarefas.
- Tratar scripts legados de bootstrap/reparo apenas por migração explícita; não reintroduzir dependência em `~/codex-bridge-main`.
- Validações que dependem de Android/ADB/veículo continuam sendo E2E separados da CI.

## Regra de atualização

Não transforme este arquivo em um log de eventos. Atualize somente quando um marco, arquitetura, bloqueio ou próximo passo material mudar. Inclua data e evidência verificável. Antes de agir em nova sessão, confirme no GitHub/CI/runtime qualquer dado que possa ter envelhecido.



- Barra dinâmica de progresso do reboot preparada; falta CI e validação visual no Termux do Poco.

- Entrada limitada no Chrome e teste fixo `Amaro` no Termux em preparação; CI e validação E2E no Poco pendentes.
