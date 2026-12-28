# Academia em Casa

App para acompanhar os treinos da família em casa. App web instalável (PWA), no mesmo formato do Caixa da Família: funciona sem internet e sincroniza pelo Supabase.

O que faz:
- Uma pessoa por membro da família, cada uma com seus planos e histórico.
- Biblioteca com 33 exercícios ilustrados com animações (alvo e equipamento), e cadastro de exercícios próprios (com animação existente ou link de imagem/GIF).
- Planos de treino com dias da semana, séries, repetições (ou segundos), descanso, observação e ordem de execução (↑↓).
- Máquina: carga em placas (padrão 7 kg por placa, ajustável em Ajustes). Digite os kg desejados e o app diz quantas placas colocar.
- Treino: iniciar/parar, check em cada série, cronômetro de descanso com bipes, vibração, tela piscando e notificação.

Arquivos:
- `index.html`, `app.js`: o app
- `catalogo.js`, `img/ex/*.svg`: exercícios padrão e animações (gerados por `node tools/figuras.mjs`)
- `sw.js`: guarda o app no aparelho para abrir offline
- Versão: a cada publicação aumente o número em `version.json`, `APP_VERSION` em `app.js` e `VERSAO` em `sw.js`. O app compara com `version.json` ao abrir e a cada sincronização, e se atualiza sozinho.
- `config.js`: endereço e chave pública do Supabase (projeto compartilhado com os outros apps; as tabelas deste começam com `acad_`)
- `supabase/schema.sql`: tabelas e regras do banco; `supabase/exercicios.sql`: exercícios padrão

Para mudar ou criar animações, edite as poses em `tools/figuras.mjs` e rode `node tools/figuras.mjs` (com `--debug` gera `tools/debug.html` com os quadros-chave).
