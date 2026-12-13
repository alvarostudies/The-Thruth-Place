# O Projeto
- Vamos fazer um site usando HTML, CSS e JS e o Back-end usando o Google Sheets e o Web App dele. O site servirá para alguém poder enviar um relato de forma anônima. O site será hospedado no Github (eu mesmo farei isso) e usará uma planilha para salvar os relatos. O site será aberto no formato Desktop e Mobile vertical.

# Formatação do Código
- Faça nomes em inglês.
- Variáveis usam `snake_case`.
- Funções e classes usam `PascalCase`.
- Constantes e enuns usam `UPPER_CASE`.
- Comentários em português e feitos apenas antes de algum bloco de código para descrever o seu uso.

# Estrutura da planilha:
- Coluna 'A' contém o ID do relato (8 digitos base64).
- Coluna 'B' contém o título do relato.
- Coluna 'C' contém o texto do relato.
- Coluna 'D' contém o link de imagem.
- Coluna 'E' contém o número de likes.
- Coluna 'F' contém o número de dislikes.

# Milestones:

## 1
- Faça a página HTML com CSS (não faça o JS ainda).
- Teremos a opção de modo diurno e noturno ao apertar em um botão no canto.
- Outro botão serve para mostrar um PopUp com uma ficha para preencher. A ficha contém: Campo de texto para o título (Máx: 64 digitos), Campo de texto para o relato (Más 320 Digitos) e Campo de texto para link de imagem (Máx 128 digitos).
- Para os relatos lidos da planilha: Temos cards que mostram apenas o título, ao apertar neles a carta vira e mostra o relato. Tem um botão "revelar imagem" que ao apertar a imagem aparece porcima do card e some ao apertar em outro card (esse botão não aparece se não tiver link de imagem na planilha).
- Tem dois botões: 1º é um coração e o 2º um dislike (dedão para baixo). Eles servem para dar ou remover like.
- No rodapé da carta temos o ID da carta.
- Temos um campo de pesquisa no topo da página. Ele acompanha a rolagem da página e tem o botão que permite filtar o relato pelo ID ou Título (procura por títulos com nome similar ao texto na pesquisa).
- As cores do site são em tons pasteis de outono.

## 2
- Faça o código do Web App para a planilha do google.
- Ao salvar um relato é obrigatório que tenho o Título e Texto, mas não o link de imagem.
- Ele envia a linhas da coluna para o site aos poucos indo de 20 em 20 relatos para carregar de forma controlada. (faça isso apenas se fizer real diferença na velocidade de acesso ao Web App).
- Salva likes e dislikes.

## 3
- Faça o JS do Site.
- Ele requisita a planilha enquanto desce a página (veja a Milestone 2 item 3).
- Envia o relato caso tenha título e texto do relato.
- As imagens são carregadas apenas quando reveladas.
- Ao apertar o botão de like/dislike (não tem como deixar like ou dislike ao mesmo tempo) ele salva na planilha.
- O botão de likes salva nos Cookies caso a pessoa já tenha deixado like/dislike naquele relato pelo ID dele.
