# Web App do Truth Place

## Instalação

1. Abra **Extensões → Apps Script** na sua planilha e cole o conteúdo de [Code.gs](./Code.gs) em `Code.gs`.
2. No começo do arquivo, preencha `SPREADSHEET_ID` com o trecho da URL entre `/d/` e `/edit`. Em `STORY_SHEET_NAME`, use o nome da aba que armazena os relatos. O padrão é `Relatos`.
3. No editor, clique em **Serviços → +**, adicione **Google Sheets API** e mantenha o identificador `Sheets`. Se você vinculou manualmente um projeto do Google Cloud ao Apps Script, ative também a Google Sheets API no Console do Cloud. [Documentação do serviço avançado](https://developers.google.com/apps-script/guides/services/advanced)
4. Execute `SetupTruthPlace` no editor e conceda as permissões solicitadas. A função prepara a aba auxiliar oculta `_TruthPlaceState`. Ela guarda as reações individuais e os identificadores de reenvio.
5. Em **Implantar → Nova implantação**, selecione **App da Web**. Configure **Executar como** a sua conta e **Quem pode acessar** como **Qualquer pessoa**, para permitir relatos sem login. Copie a URL terminada em `/exec` e abra-a em uma janela anônima. A resposta deve ser um JSON com `ok: true`. [Publicação de Web Apps](https://developers.google.com/apps-script/guides/web) · [Níveis de acesso](https://developers.google.com/apps-script/manifest/web-app-api-executable?hl=pt-br)

A aba de relatos usa `A` para o ID Base64 de oito caracteres, `B` para título, `C` para texto, `D` para link da imagem, `E` para curtidas e `F` para dislikes. Um cabeçalho na primeira linha é opcional.

## API usada pelo site

### Consultar relatos

| Requisição | Resultado |
| --- | --- |
| `GET /exec` | Lista os relatos mais recentes, do último para o primeiro. |
| `GET /exec?cursor=41` | Continua a listagem a partir do cursor da resposta anterior. |
| `GET /exec?id=Yf8mQ2aK` | Retorna um relato pelo ID exato. |

A lista responde com `{ "ok": true, "stories": [], "next_cursor": null }`. Cada relato tem `id`, `title`, `body`, `image_url`, `likes` e `dislikes`. O campo `image_url` fica vazio quando o relato não tem imagem. Quando `next_cursor` é `null`, a listagem terminou.

Cada resposta traz até 20 relatos. Em uma aba com relatos em linhas consecutivas, uma leitura de até 21 linhas é suficiente para montar a página e detectar se existe outra. O cursor acompanha o número da linha, então novos relatos adicionados ao fim da aba aparecem ao reiniciar a listagem, sem deslocar as páginas que o visitante já está percorrendo.

Monte os parâmetros de URL com `URLSearchParams`, pois um ID Base64 pode conter `+` ou `/`.

### Publicar e reagir

Envie `POST` para `/exec` com corpo `application/x-www-form-urlencoded`. No navegador, passe um `URLSearchParams` como `body` do `fetch`. O Content Service redireciona a resposta, então mantenha o seguimento de redirecionamentos. [Redirecionamentos do Content Service](https://developers.google.com/apps-script/guides/content#redirects)

| `action` | Campos | Campos da resposta com `ok: true` |
| --- | --- | --- |
| `create_story` | `title` e `body` obrigatórios. `image_url` e `request_id` opcionais. | `story` com o ID gerado e os contadores zerados em uma nova publicação. |
| `set_reaction` | `id`, `voter_id` e `reaction`. | `id`, `reaction`, `likes` e `dislikes` atualizados. |

- Na publicação, o título aceita até 64 caracteres e o texto até 320. O link da imagem é opcional e deve usar HTTP ou HTTPS. Gere um `request_id` com `crypto.randomUUID()` para cada novo relato e reutilize-o ao repetir o mesmo envio após uma falha de rede.
- Para reagir, reutilize o mesmo UUID v4 anônimo de navegador em `voter_id`. Envie `like` para curtir, `dislike` para trocar para dislike ou `none` para remover. Repetir o mesmo estado mantém a contagem. O site guarda o UUID e a reação por ID nos cookies.
- As falhas retornam `{ "ok": false, "error": { "code": "...", "message": "..." } }`. Confira `ok` no JSON ao processar a resposta.

### Teste após a implantação

```bash
web_app_url='COLE_A_URL_EXEC'

curl --location --silent --show-error "$web_app_url"

curl --location --silent --show-error "$web_app_url" \
    --data-urlencode 'action=create_story' \
    --data-urlencode 'title=Relato de teste' \
    --data-urlencode 'body=Teste de publicação.'
```

O segundo comando grava um relato. Confira o ID e os contadores na aba de relatos. Para testar uma reação, substitua `COLE_O_ID_GERADO` pelo valor retornado.

```bash
curl --location --silent --show-error "$web_app_url" \
    --data-urlencode 'action=set_reaction' \
    --data-urlencode 'id=COLE_O_ID_GERADO' \
    --data-urlencode 'voter_id=623dc53f-10a6-4a31-9533-c8eec0160416' \
    --data-urlencode 'reaction=like'
```

Repita o comando primeiro com `like`, depois com `dislike` e por fim com `none`. Isso verifica a repetição, a troca e a remoção da reação.
