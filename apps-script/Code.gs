// Configure o arquivo e a aba que contém os relatos nas colunas A–F.
const SPREADSHEET_ID = "COLE_O_ID_DA_PLANILHA";
const STORY_SHEET_NAME = "Relatos";

const STATE_SHEET_NAME = "_TruthPlaceState";
const PAGE_SIZE = 20;
const STORY_COLUMN_COUNT = 6;
const COUNTER_COLUMN = 5;
const MAX_TITLE_LENGTH = 64;
const MAX_BODY_LENGTH = 320;
const MAX_IMAGE_URL_LENGTH = 128;
const STORY_ID_PATTERN = /^[A-Za-z0-9+/]{8}$/;
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const IMAGE_URL_PATTERN = /^https?:\/\/(?:\[[a-f0-9:.]+\]|[a-z0-9\u0080-\uffff][a-z0-9.\u0080-\uffff-]*)(?::\d{1,5})?(?:[/?#][^\s\\]*)?$/i;
const REACTIONS = ["like", "dislike", "none"];

class RequestError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

// Executada pelo proprietário para preparar a aba de controle antes da publicação.
function SetupTruthPlace() {
    if (typeof Sheets === "undefined") {
        throw new Error("Adicione o serviço Google Sheets API ao projeto do Apps Script.");
    }

    RunWithWriteLock(() => {
        const spreadsheet = OpenSpreadsheet();
        GetStorySheet(spreadsheet);

        let state_sheet = spreadsheet.getSheetByName(STATE_SHEET_NAME);
        if (!state_sheet) {
            state_sheet = spreadsheet.insertSheet(STATE_SHEET_NAME);
        }

        const header = state_sheet.getRange(1, 1, 1, 2);
        if (state_sheet.getLastRow() === 0) {
            header.setValues([["key", "value"]]);
        } else {
            const [[key, value]] = header.getValues();
            if (key !== "key" || value !== "value") {
                throw new Error("A aba _TruthPlaceState já existe e tem outro formato.");
            }
        }

        if (!state_sheet.isSheetHidden()) {
            state_sheet.hideSheet();
        }
        SpreadsheetApp.flush();
    });
}

// Os nomes doGet e doPost são os pontos de entrada exigidos pelo Apps Script.
function doGet(event) {
    return Respond(() => {
        const parameters = event?.parameter ?? {};
        const story_sheet = GetStorySheet(OpenSpreadsheet());

        if (parameters.id !== undefined) {
            const id = ReadStoryId(parameters.id);
            return { story: ReadStoredStory(story_sheet, id).story };
        }

        return ListStories(story_sheet, parameters.cursor);
    });
}

function doPost(event) {
    return Respond(() => {
        const parameters = event?.parameter ?? {};

        switch (parameters.action) {
            case "create_story":
                return CreateStory(parameters);
            case "set_reaction":
                return SetReaction(parameters);
            default:
                throw new RequestError("INVALID_ACTION", "Informe uma ação válida.");
        }
    });
}

function ListStories(story_sheet, cursor) {
    const last_row = story_sheet.getLastRow();
    let end_row = last_row;
    if (cursor !== undefined) {
        const cursor_row = Number(cursor);
        if (!/^[1-9]\d*$/.test(cursor) || !Number.isSafeInteger(cursor_row)) {
            throw new RequestError("INVALID_CURSOR", "Use o cursor retornado na página anterior.");
        }
        end_row = Math.min(last_row, cursor_row);
    }

    // Lê apenas a janela necessária e procura um relato extra para indicar a próxima página.
    const stories = [];
    while (end_row > 0) {
        const row_count = Math.min(PAGE_SIZE + 1, end_row);
        const first_row = end_row - row_count + 1;
        const rows = story_sheet.getRange(first_row, 1, row_count, STORY_COLUMN_COUNT).getValues();

        for (let index = rows.length - 1; index >= 0; index -= 1) {
            const story = ToStory(rows[index]);
            if (!story) {
                continue;
            }
            if (stories.length === PAGE_SIZE) {
                return { stories, next_cursor: String(first_row + index) };
            }
            stories.push(story);
        }
        end_row = first_row - 1;
    }

    return { stories, next_cursor: null };
}

function CreateStory(parameters) {
    const title = (parameters.title ?? "").trim();
    const body = (parameters.body ?? "").trim();
    const image_url = (parameters.image_url ?? "").trim();
    const request_id = (parameters.request_id ?? "").toLowerCase();

    if (!title || title.length > MAX_TITLE_LENGTH) {
        throw new RequestError("INVALID_TITLE", `O título deve ter entre 1 e ${MAX_TITLE_LENGTH} caracteres.`);
    }
    if (!body || body.length > MAX_BODY_LENGTH) {
        throw new RequestError("INVALID_BODY", `O relato deve ter entre 1 e ${MAX_BODY_LENGTH} caracteres.`);
    }
    if (image_url && (image_url.length > MAX_IMAGE_URL_LENGTH || !IMAGE_URL_PATTERN.test(image_url))) {
        throw new RequestError("INVALID_IMAGE_URL", `Informe um link HTTP ou HTTPS com até ${MAX_IMAGE_URL_LENGTH} caracteres.`);
    }
    if (request_id && !UUID_PATTERN.test(request_id)) {
        throw new RequestError("INVALID_REQUEST_ID", "Use um UUID v4 como identificador do envio.");
    }

    return RunWithWriteLock(() => {
        const spreadsheet = OpenSpreadsheet();
        const story_sheet = GetStorySheet(spreadsheet);
        const state_sheet = GetStateSheet(spreadsheet);
        const request_key = `story:${request_id}`;
        const previous_request = request_id ? FindExact(state_sheet, request_key) : null;

        if (previous_request) {
            const id = previous_request.offset(0, 1).getValue();
            const { story } = ReadStoredStory(story_sheet, id);
            if (story.title !== title || story.body !== body || story.image_url !== image_url) {
                throw new RequestError("REQUEST_CONFLICT", "Use um novo identificador para publicar outro relato.");
            }
            return { story };
        }

        const id = GenerateStoryId(story_sheet);
        const writes = [AppendRow(story_sheet, [id, title, body, image_url, 0, 0])];
        if (request_id) {
            writes.push(AppendRow(state_sheet, [request_key, id]));
        }

        WriteBatch(spreadsheet, writes);
        return { story: { id, title, body, image_url, likes: 0, dislikes: 0 } };
    });
}

function SetReaction(parameters) {
    const id = ReadStoryId(parameters.id);
    const voter_id = (parameters.voter_id ?? "").toLowerCase();
    const reaction = parameters.reaction;

    if (!UUID_PATTERN.test(voter_id)) {
        throw new RequestError("INVALID_VOTER", "Use um UUID v4 como identificador anônimo do navegador.");
    }
    if (!REACTIONS.includes(reaction)) {
        throw new RequestError("INVALID_REACTION", "Use like, dislike ou none para a reação.");
    }

    // Usa uma chave por relato e navegador, sem salvar o UUID do navegador na planilha.
    const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, `${id}:${voter_id}`, Utilities.Charset.UTF_8);
    const reaction_key = `reaction:${Utilities.base64EncodeWebSafe(digest)}`;

    return RunWithWriteLock(() => {
        const spreadsheet = OpenSpreadsheet();
        const story_sheet = GetStorySheet(spreadsheet);
        const state_sheet = GetStateSheet(spreadsheet);
        const { row, story } = ReadStoredStory(story_sheet, id);
        const stored_reaction = FindExact(state_sheet, reaction_key);
        const previous_reaction = stored_reaction ? stored_reaction.offset(0, 1).getValue() : "none";

        if (previous_reaction === reaction) {
            return { id, reaction, likes: story.likes, dislikes: story.dislikes };
        }

        const likes = Math.max(0, story.likes + Number(reaction === "like") - Number(previous_reaction === "like"));
        const dislikes = Math.max(0, story.dislikes + Number(reaction === "dislike") - Number(previous_reaction === "dislike"));
        if (!Number.isSafeInteger(likes) || !Number.isSafeInteger(dislikes)) {
            throw new RequestError("REACTION_LIMIT", "O contador de reações atingiu o limite.");
        }

        // Grava a reação individual e os dois contadores na mesma operação atômica.
        const reaction_write = stored_reaction
            ? UpdateRow(state_sheet, stored_reaction.getRow(), 2, [reaction])
            : AppendRow(state_sheet, [reaction_key, reaction]);
        WriteBatch(spreadsheet, [UpdateRow(story_sheet, row, COUNTER_COLUMN, [likes, dislikes]), reaction_write]);
        return { id, reaction, likes, dislikes };
    });
}

function ReadStoryId(value) {
    if (!STORY_ID_PATTERN.test(value ?? "")) {
        throw new RequestError("INVALID_ID", "Informe um ID de relato com oito caracteres Base64.");
    }
    return value;
}

function ReadStoredStory(story_sheet, id) {
    const id_cell = FindExact(story_sheet, id);
    if (id_cell) {
        const row = id_cell.getRow();
        const [cells] = story_sheet.getRange(row, 1, 1, STORY_COLUMN_COUNT).getValues();
        const story = ToStory(cells);
        if (story) {
            return { row, story };
        }
    }

    throw new RequestError("STORY_NOT_FOUND", "Relato não encontrado.");
}

function ToStory(cells) {
    const [id_cell, title_cell, body_cell, image_cell, likes, dislikes] = cells;
    const id = String(id_cell);
    const title = String(title_cell);
    const body = String(body_cell);
    const image_url = String(image_cell).trim();

    if (!STORY_ID_PATTERN.test(id) || !title.trim() || !body.trim()) {
        return null;
    }

    return {
        id,
        title,
        body,
        image_url: IMAGE_URL_PATTERN.test(image_url) ? image_url : "",
        likes: ReadCounter(likes),
        dislikes: ReadCounter(dislikes),
    };
}

function ReadCounter(value) {
    const count = Number(value);
    return Number.isSafeInteger(count) && count >= 0 ? count : 0;
}

function FindExact(sheet, key) {
    const last_row = sheet.getLastRow();
    if (last_row === 0) {
        return null;
    }
    return sheet.getRange(1, 1, last_row, 1)
        .createTextFinder(key)
        .matchEntireCell(true)
        .matchCase(true)
        .findNext();
}

function GenerateStoryId(story_sheet) {
    let id;
    do {
        const hex = Utilities.getUuid().replace(/-/g, "").slice(0, 12);
        const bytes = hex.match(/../g).map((pair) => {
            const value = parseInt(pair, 16);
            return value > 127 ? value - 256 : value;
        });
        id = Utilities.base64Encode(bytes);
    } while (FindExact(story_sheet, id));
    return id;
}

function OpenSpreadsheet() {
    if (SPREADSHEET_ID === "COLE_O_ID_DA_PLANILHA" || STORY_SHEET_NAME === STATE_SHEET_NAME) {
        throw new RequestError("SETUP_REQUIRED", "Configure SPREADSHEET_ID e STORY_SHEET_NAME no Code.gs.");
    }
    return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function GetStorySheet(spreadsheet) {
    const story_sheet = spreadsheet.getSheetByName(STORY_SHEET_NAME);
    if (!story_sheet) {
        throw new RequestError("SETUP_REQUIRED", "Ajuste STORY_SHEET_NAME para o nome da aba de relatos.");
    }
    return story_sheet;
}

function GetStateSheet(spreadsheet) {
    const state_sheet = spreadsheet.getSheetByName(STATE_SHEET_NAME);
    if (!state_sheet) {
        throw new RequestError("SETUP_REQUIRED", "Execute SetupTruthPlace no editor do Apps Script.");
    }
    return state_sheet;
}

function RunWithWriteLock(operation) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) {
        throw new RequestError("BUSY", "A planilha está ocupada. Tente novamente.");
    }
    try {
        return operation();
    } finally {
        lock.releaseLock();
    }
}

// Grava strings literalmente para que o Sheets mantenha os IDs e textos como texto.
function WriteCells(values) {
    return values.map((value) => ({
        userEnteredValue: typeof value === "number" ? { numberValue: value } : { stringValue: value },
    }));
}

function AppendRow(sheet, values) {
    return {
        appendCells: {
            sheetId: sheet.getSheetId(),
            rows: [{ values: WriteCells(values) }],
            fields: "userEnteredValue",
        },
    };
}

function UpdateRow(sheet, row, column, values) {
    return {
        updateCells: {
            start: { sheetId: sheet.getSheetId(), rowIndex: row - 1, columnIndex: column - 1 },
            rows: [{ values: WriteCells(values) }],
            fields: "userEnteredValue",
        },
    };
}

function WriteBatch(spreadsheet, requests) {
    if (typeof Sheets === "undefined") {
        throw new RequestError("SETUP_REQUIRED", "Adicione o serviço Google Sheets API ao projeto do Apps Script.");
    }
    Sheets.Spreadsheets.batchUpdate({ requests }, spreadsheet.getId());
}

function Respond(operation) {
    let response;
    try {
        response = { ok: true, ...operation() };
    } catch (error) {
        const known_error = error instanceof RequestError;
        response = {
            ok: false,
            error: {
                code: known_error ? error.code : "INTERNAL_ERROR",
                message: known_error ? error.message : "O Web App não conseguiu acessar ou atualizar a planilha.",
            },
        };
    }
    return ContentService.createTextOutput(JSON.stringify(response)).setMimeType(ContentService.MimeType.JSON);
}
