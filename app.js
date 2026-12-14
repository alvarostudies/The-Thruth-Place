"use strict";

const WEB_APP_URL = "https://script.google.com/macros/s/AKfycbxrJWi2MeReBoljlV4MzUen6Gsv0WHIed1MNjlW_BuRnkF_Lnm6UIrRGo6VCcnlh-KB/exec";
const PAGE_SIZE = 20;
const REQUEST_TIMEOUT_MS = 30000;
const COOKIE_AGE_SECONDS = 365 * 24 * 60 * 60;
const VOTER_COOKIE = "truth_place_voter";
const REACTION_COOKIE_PREFIX = "truth_place_reaction_";
const STORY_ID_PATTERN = /^[A-Za-z0-9+/]{8}$/;
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const CARD_COLORS = ["ClayCard", "WheatCard", "SageCard", "RoseCard"];

const story_grid = document.getElementById("story_grid");
const story_template = document.getElementById("story_template");
const stories_title = document.getElementById("stories_title");
const story_status = document.getElementById("story_status");
const more_stories = document.getElementById("more_stories");
const retry_stories = document.getElementById("retry_stories");
const page_notice = document.getElementById("page_notice");
const search_form = document.getElementById("search_form");
const search_input = document.getElementById("story_search");
const search_mode = document.getElementById("search_mode");
const age_dialog = document.getElementById("age_dialog");
const confirm_age = document.getElementById("confirm_age");
const write_dialog = document.getElementById("write_dialog");
const write_form = document.getElementById("write_form");
const write_status = document.getElementById("write_status");
const open_write_dialog = document.getElementById("open_write_dialog");
const close_write_dialog = document.getElementById("close_write_dialog");
const publish_story = document.getElementById("publish_story");
const title_field = document.getElementById("story_title");
const body_field = document.getElementById("story_body");
const image_field = document.getElementById("image_url");

const stories = new Map();
const feed_ids = new Set();
const feed_view = CreateView("feed");
let active_view = feed_view;
let next_cursor;
let page_request = null;
let active_photo = null;
let publication = null;
let is_publishing = false;

const page_observer = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => {
        if (!more_stories.hidden && entries.some((entry) => entry.isIntersecting)) {
            LoadView(active_view);
        }
    }, { rootMargin: "0px 0px 220px 0px" })
    : null;

class ApiError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

// Usa os parâmetros aceitos pelo Apps Script e segue o redirecionamento do Content Service.
async function RequestApi({ query, body } = {}) {
    const url = new URL(WEB_APP_URL);
    url.search = new URLSearchParams(query).toString();

    let response;
    try {
        response = await fetch(url, {
            method: body ? "POST" : "GET",
            body: body ? new URLSearchParams(body) : undefined,
            credentials: "omit",
            cache: "no-store",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
    } catch {
        throw new ApiError("CONNECTION_ERROR", "Não foi possível conectar ao Web App. Tente novamente.");
    }

    let data;
    try {
        data = await response.json();
    } catch {
        throw new ApiError("INVALID_RESPONSE", "O Web App não retornou uma resposta em JSON.");
    }
    if (!response.ok || data?.ok !== true) {
        throw new ApiError(data?.error?.code, data?.error?.message || "Não foi possível concluir a solicitação.");
    }
    return data;
}

function ReadImageUrl(value) {
    if (!value) {
        return "";
    }
    try {
        const url = new URL(value);
        if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
            return url.href;
        }
    } catch {
        return "";
    }
    return "";
}

function ReadCount(value) {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new ApiError("INVALID_RESPONSE", "O Web App devolveu um contador inválido.");
    }
    return value;
}

function RememberStory(story) {
    if (!story || typeof story.id !== "string" || !STORY_ID_PATTERN.test(story.id)
        || typeof story.title !== "string" || !story.title.trim()
        || typeof story.body !== "string" || !story.body.trim()) {
        throw new ApiError("INVALID_RESPONSE", "O Web App devolveu um relato inválido.");
    }

    if (!stories.has(story.id)) {
        const record = {
            id: story.id,
            title: story.title,
            body: story.body,
            image_url: ReadImageUrl(story.image_url),
            likes: ReadCount(story.likes),
            dislikes: ReadCount(story.dislikes),
            title_words: SearchWords(story.title),
            reaction: ReadCookie(ReactionCookieName(story.id)),
            reacting: false,
            card: null,
        };
        stories.set(record.id, record);
    }
    return stories.get(story.id);
}

// Compartilha a leitura de páginas entre a rolagem e a busca por título.
function ReadNextPage() {
    if (next_cursor === null) {
        return Promise.resolve();
    }
    if (!page_request) {
        const cursor = next_cursor;
        const query = cursor === undefined ? {} : { cursor };
        page_request = RequestApi({ query }).then((data) => {
            const following_cursor = data.next_cursor;
            if (!Array.isArray(data.stories) || (following_cursor !== null
                && (typeof following_cursor !== "string" || !/^[1-9]\d*$/.test(following_cursor)
                    || !Number.isSafeInteger(Number(following_cursor))
                    || (cursor !== undefined && Number(following_cursor) >= Number(cursor))))) {
                throw new ApiError("INVALID_RESPONSE", "O Web App devolveu uma página inválida.");
            }
            const page = data.stories.map(RememberStory);
            for (const story of page) {
                feed_ids.add(story.id);
            }
            next_cursor = following_cursor;
        }).finally(() => {
            page_request = null;
        });
    }
    return page_request;
}

function CreateView(mode, query = "") {
    return { mode, query, words: SearchWords(query), visible_count: 0, result_id: null, loading: false, error: "" };
}

function MatchingIds(view) {
    if (view.mode === "feed") {
        return Array.from(feed_ids);
    }
    if (view.mode === "id") {
        return view.result_id ? [view.result_id] : [];
    }
    return Array.from(feed_ids).filter((id) => {
        const title_words = stories.get(id).title_words;
        return view.words.every((query_word) => title_words.some((title_word) => IsSimilarWord(query_word, title_word)));
    });
}

async function LoadView(view) {
    if (age_dialog.open || view.loading || view !== active_view) {
        return;
    }

    view.loading = true;
    view.error = "";
    const limit = view.visible_count + PAGE_SIZE;
    RenderView(view);

    try {
        if (view.mode === "id") {
            if (!stories.has(view.query)) {
                const data = await RequestApi({ query: { id: view.query } });
                if (data.story?.id !== view.query) {
                    throw new ApiError("INVALID_RESPONSE", "O Web App devolveu um ID diferente do solicitado.");
                }
                RememberStory(data.story);
            }
            view.result_id = view.query;
        } else {
            while (view === active_view && next_cursor !== null && MatchingIds(view).length < limit) {
                await ReadNextPage();
            }
        }

        if (view === active_view) {
            view.visible_count = limit;
        }
    } catch (error) {
        if (view.mode === "id" && error.code === "STORY_NOT_FOUND") {
            view.visible_count = PAGE_SIZE;
        } else {
            view.error = error.message;
        }
    } finally {
        view.loading = false;
        RenderView(view);
    }
}

function ShowView(view) {
    if (active_view !== view) {
        ClosePhoto();
        story_grid.querySelector(".StoryPanel[open]")?.removeAttribute("open");
        story_grid.replaceChildren();
    }
    active_view = view;
    stories_title.textContent = view.mode === "feed" ? "Relatos recentes" : "Resultados da busca";
    if (!view.visible_count && !view.error && !view.loading) {
        LoadView(view);
    } else {
        RenderView(view);
    }
}

function RenderView(view) {
    if (view !== active_view) {
        return;
    }

    const matches = MatchingIds(view);
    const visible_ids = matches.slice(0, view.visible_count);
    let current = story_grid.firstElementChild;

    for (const id of visible_ids) {
        const record = stories.get(id);
        const card = record.card ?? CreateCard(record);
        if (card === current) {
            current = current.nextElementSibling;
        } else {
            story_grid.insertBefore(card, current);
        }
    }
    while (current) {
        const next = current.nextElementSibling;
        current.remove();
        current = next;
    }

    page_observer?.unobserve(more_stories);
    more_stories.hidden = view.loading || Boolean(view.error) || view.mode === "id"
        || (matches.length <= view.visible_count && next_cursor === null);
    retry_stories.hidden = !view.error;
    if (!more_stories.hidden && view.mode === "feed") {
        page_observer?.observe(more_stories);
    }

    if (view.error) {
        story_status.textContent = view.error;
    } else if (view.loading) {
        story_status.textContent = view.mode === "feed" ? "Carregando relatos…" : "Buscando relatos…";
    } else if (matches.length === 0) {
        story_status.textContent = view.mode === "feed" ? "Ainda não há relatos publicados." : "Nenhum relato encontrado.";
    } else {
        story_status.textContent = "";
    }
}

// A busca por título ignora acentos e aceita palavras parciais e pequenos erros de digitação.
function SearchWords(value) {
    return value.normalize("NFD").toLocaleLowerCase("pt-BR").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function IsSimilarWord(query_word, title_word) {
    if (title_word.includes(query_word)) {
        return true;
    }
    const limit = query_word.length >= 6 ? 2 : 1;
    if (query_word.length < 4 || Math.abs(query_word.length - title_word.length) > limit) {
        return false;
    }

    let previous = Array.from({ length: title_word.length + 1 }, (_, index) => index);
    for (let row = 1; row <= query_word.length; row += 1) {
        const current = [row];
        for (let column = 1; column <= title_word.length; column += 1) {
            const substitution = Number(query_word[row - 1] !== title_word[column - 1]);
            current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, previous[column - 1] + substitution);
        }
        previous = current;
    }
    return previous[title_word.length] <= limit;
}

function SubmitSearch(event) {
    event.preventDefault();
    const query = search_input.value.trim();
    const mode = search_mode.value;
    page_notice.textContent = "";
    if (!query) {
        ShowView(feed_view);
        return;
    }

    const value = mode === "id" ? query.replace(/^#/, "") : query;
    if (mode === "id" && !STORY_ID_PATTERN.test(value)) {
        search_input.setCustomValidity("Digite um ID de relato com oito caracteres.");
    } else if (mode === "title" && SearchWords(value).length === 0) {
        search_input.setCustomValidity("Digite pelo menos uma letra ou um número.");
    }

    if (search_input.reportValidity()) {
        ShowView(CreateView(mode, value));
        ScrollToStories();
    }
}

function ScrollToStories() {
    document.getElementById("stories").scrollIntoView({ block: "start" });
}

function CreateCard(record) {
    const card = story_template.content.firstElementChild.cloneNode(true);
    const color_index = Array.from(record.id).reduce((sum, character) => sum + character.charCodeAt(0), 0);
    const title = card.querySelector(".StoryTitle");
    title.id = `title_${record.id}`;
    title.textContent = record.title;
    card.id = `story_${record.id}`;
    card.classList.add(CARD_COLORS[color_index % CARD_COLORS.length]);
    card.setAttribute("aria-labelledby", title.id);
    card.querySelector(".StoryText").textContent = record.body;
    card.querySelector(".StoryId").textContent = `#${record.id}`;
    record.card = card;

    const reveal = card.querySelector(".RevealButton");
    if (record.image_url) {
        const overlay = card.querySelector(".StoryImage");
        overlay.id = `image_${record.id}`;
        reveal.hidden = false;
        reveal.setAttribute("aria-controls", overlay.id);
        reveal.addEventListener("click", () => ShowPhoto(record));
        overlay.querySelector(".PhotoClose").addEventListener("click", () => ClosePhoto(true));
    }

    for (const button of card.querySelectorAll(".Reaction")) {
        button.addEventListener("click", () => SaveReaction(record, button.dataset.reaction));
    }
    RenderReaction(record);
    return card;
}

// A URL da imagem só entra no elemento quando a pessoa escolhe revelá-la.
function ShowPhoto(record) {
    ClosePhoto();

    const card = record.card;
    const overlay = card.querySelector(".StoryImage");
    const image = overlay.querySelector(".StoryPhoto");
    const status = overlay.querySelector(".PhotoStatus");
    const reveal = card.querySelector(".RevealButton");
    active_photo = { card, overlay, reveal };
    reveal.setAttribute("aria-expanded", "true");
    overlay.hidden = false;
    overlay.querySelector(".PhotoClose").focus({ preventScroll: true });
    card.querySelector(".StoryPanel").inert = true;
    card.querySelector(".StoryFooter").inert = true;

    if (!image.hasAttribute("src")) {
        status.textContent = "Carregando imagem…";
        image.hidden = true;
        image.onload = () => {
            image.hidden = false;
            status.textContent = "";
        };
        image.onerror = () => {
            image.removeAttribute("src");
            status.textContent = "Não foi possível carregar a imagem.";
        };
        image.src = record.image_url;
    }
}

function ClosePhoto(restore_focus = false) {
    if (!active_photo) {
        return;
    }
    const { card, overlay, reveal } = active_photo;
    active_photo = null;
    overlay.hidden = true;
    card.querySelector(".StoryPanel").inert = false;
    card.querySelector(".StoryFooter").inert = false;
    reveal.setAttribute("aria-expanded", "false");
    if (restore_focus) {
        reveal.focus({ preventScroll: true });
    }
}

function ReadCookie(name) {
    try {
        const cookie = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
        return cookie ? cookie.slice(name.length + 1) : "";
    } catch {
        return "";
    }
}

function WriteCookie(name, value, age = COOKIE_AGE_SECONDS) {
    const path = new URL(".", location.href).pathname;
    const secure = location.protocol === "https:" ? "; Secure" : "";
    try {
        document.cookie = `${name}=${value}; Max-Age=${age}; Path=${path}; SameSite=Lax${secure}`;
        return ReadCookie(name) === value;
    } catch {
        return false;
    }
}

function CreateUuid() {
    if (typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function ReactionCookieName(id) {
    return REACTION_COOKIE_PREFIX + id.replace(/\+/g, "-").replace(/\//g, "_");
}

function GetVoterId() {
    const previous_id = ReadCookie(VOTER_COOKIE);
    const voter_id = UUID_PATTERN.test(previous_id) ? previous_id : CreateUuid();
    if (!WriteCookie(VOTER_COOKIE, voter_id)) {
        throw new Error("Ative os cookies para salvar sua reação.");
    }
    return voter_id;
}

function RenderReaction(record) {
    for (const button of record.card.querySelectorAll(".Reaction")) {
        const is_like = button.dataset.reaction === "like";
        const count = is_like ? record.likes : record.dislikes;
        const label = is_like ? "Curtir" : "Não curtir";
        button.setAttribute("aria-pressed", String(record.reaction === button.dataset.reaction));
        button.setAttribute("aria-disabled", String(record.reacting));
        button.setAttribute("aria-label", `${label} (${count})`);
        button.querySelector(".ReactionCount").textContent = count;
    }
}

// Envia o estado desejado e só registra a reação local depois da confirmação da planilha.
async function SaveReaction(record, target) {
    if (record.reacting) {
        return;
    }
    const status = record.card.querySelector(".ReactionStatus");
    const cookie_name = ReactionCookieName(record.id);
    const reaction = ReadCookie(cookie_name) === target ? "none" : target;
    record.reacting = true;
    status.textContent = "";
    RenderReaction(record);

    try {
        const voter_id = GetVoterId();
        const data = await RequestApi({ body: { action: "set_reaction", id: record.id, voter_id, reaction } });
        if (data.id !== record.id || data.reaction !== reaction) {
            throw new ApiError("INVALID_RESPONSE", "O Web App não confirmou a reação.");
        }
        const likes = ReadCount(data.likes);
        const dislikes = ReadCount(data.dislikes);
        record.likes = likes;
        record.dislikes = dislikes;
        record.reaction = reaction;
        const saved = reaction === "none" ? WriteCookie(cookie_name, "", 0) : WriteCookie(cookie_name, reaction);
        if (!saved) {
            status.textContent = "Reação salva. Ative os cookies para lembrar sua escolha neste navegador.";
        }
    } catch (error) {
        status.textContent = error.message;
    } finally {
        record.reacting = false;
        RenderReaction(record);
    }
}

function SetPublishing(publishing) {
    is_publishing = publishing;
    for (const field of [title_field, body_field, image_field]) {
        field.readOnly = publishing;
    }
    publish_story.disabled = publishing;
    close_write_dialog.disabled = publishing;
}

async function SubmitStory(event) {
    event.preventDefault();
    if (is_publishing) {
        return;
    }
    const title = title_field.value.trim();
    const body = body_field.value.trim();
    const image_url = image_field.value.trim();

    title_field.setCustomValidity(title && title.length <= title_field.maxLength ? "" : "Preencha o título com até 64 caracteres.");
    body_field.setCustomValidity(body && body.length <= body_field.maxLength ? "" : "Preencha o relato com até 320 caracteres.");
    image_field.setCustomValidity(!image_url || ReadImageUrl(image_url)
        ? "" : "Informe um link HTTP ou HTTPS.");
    if (!write_form.reportValidity()) {
        return;
    }

    const draft = JSON.stringify([title, body, image_url]);
    if (publication?.draft !== draft) {
        publication = { draft, request_id: CreateUuid() };
    }

    SetPublishing(true);
    write_status.textContent = "Publicando relato…";
    try {
        const data = await RequestApi({ body: { action: "create_story", title, body, image_url, request_id: publication.request_id } });
        const story = RememberStory(data.story);
        const previous_ids = Array.from(feed_ids);
        feed_ids.clear();
        feed_ids.add(story.id);
        for (const id of previous_ids) {
            feed_ids.add(id);
        }
        feed_view.error = "";
        feed_view.visible_count = Math.max(feed_view.visible_count, 1);
        publication = null;
        write_form.reset();
        write_dialog.close();
        search_input.value = "";
        search_input.setCustomValidity("");
        ShowView(feed_view);
        page_notice.textContent = "Relato publicado.";
        ScrollToStories();
        story.card.querySelector(".StoryToggle").focus({ preventScroll: true });
    } catch (error) {
        write_status.textContent = error.message;
    } finally {
        SetPublishing(false);
    }
}

// Registra os controles da página.
search_form.addEventListener("submit", SubmitSearch);
search_input.addEventListener("input", () => {
    search_input.setCustomValidity("");
    if (!search_input.value.trim() && active_view !== feed_view) {
        ShowView(feed_view);
        ScrollToStories();
    }
});
search_mode.addEventListener("change", () => {
    search_input.setCustomValidity("");
    search_input.placeholder = search_mode.value === "id" ? "Buscar por ID…" : "Buscar relatos…";
});

more_stories.addEventListener("click", () => LoadView(active_view));
retry_stories.addEventListener("click", () => LoadView(active_view));

document.addEventListener("click", (event) => {
    if (active_photo && !active_photo.overlay.contains(event.target) && !active_photo.reveal.contains(event.target)) {
        ClosePhoto();
    }
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && active_photo) {
        event.preventDefault();
        ClosePhoto(true);
    }
});

open_write_dialog.addEventListener("click", () => {
    if (!is_publishing) {
        write_status.textContent = "";
        write_dialog.showModal();
    }
});
close_write_dialog.addEventListener("click", () => write_dialog.close());
write_dialog.addEventListener("cancel", (event) => {
    if (is_publishing) {
        event.preventDefault();
    }
});
write_form.addEventListener("submit", SubmitStory);
for (const field of [title_field, body_field, image_field]) {
    field.addEventListener("input", () => field.setCustomValidity(""));
}

// Libera a leitura após a confirmação e repete a pergunta ao retornar pelo histórico.
age_dialog.addEventListener("cancel", (event) => event.preventDefault());
confirm_age.addEventListener("click", () => {
    age_dialog.close();
    document.getElementById("search_submit").disabled = false;
    open_write_dialog.disabled = false;
    ShowView(active_view);
});
window.addEventListener("pageshow", (event) => {
    if (event.persisted && !age_dialog.open) {
        age_dialog.showModal();
    }
});
age_dialog.showModal();
