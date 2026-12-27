/**
 * KREIT · GENY NETWORK
 * Frontend Application & Real-Time 5-Second Bot Synchronization
 */

(function () {
    let globalData = null;
    let currentTab = "kreit";
    let currentKreitView = "leaderboard";
    let currentLeaderFilter = "coins";
    let searchQuery = "";
    let selectedColor = "all";
    let sortBy = "coins";
    let shopCatalog = null;
    let isCaseOpening = false;
    let shopCatalogLoading = false;
    let lastShopCatalogAttemptAt = 0;
    let newsItems = [];
    let newsIndex = 0;
    let newsLoading = false;
    let lastNewsFetchAt = 0;

    // Current authorized user (saved in localStorage)
    let currentUser = null;
    let needsFreshLogin = false;
    // Discord IDs are decimal strings. An unsafe JS number has already lost digits.
    function snowflake(value) {
        if (typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value)) return value;
        if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
        return "";
    }
    try {
        const savedAuth = localStorage.getItem("kreit_auth_user");
        if (savedAuth) {
            const saved = JSON.parse(savedAuth);
            const id = saved && snowflake(saved.user_id);
            if (id) currentUser = { ...saved, user_id: id };
            else {
                needsFreshLogin = true;
                localStorage.removeItem("kreit_auth_user");
            }
        }
    } catch (e) {
        currentUser = null;
    }

    // Shield emoji mapper
    function getShieldPath(factor) {
        const f = parseFloat(factor || 60);
        if (f <= 30.0) return "/assets/emojis/shield_red.png";
        if (f < 50.0) return "/assets/emojis/shield_orange.png";
        return "/assets/emojis/shield_green.png";
    }

    function formatNumber(num) {
        if (num === null || num === undefined) return "0";
        return Math.floor(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    }

    function formatStars(val) {
        const f = parseFloat(val || 0);
        return f % 1 !== 0 ? f.toFixed(1) : Math.floor(f).toString();
    }

    function getGenColorHex(val) {
        if (!val) return "#ffffff";
        if (typeof val === "string" && /^#[0-9a-f]{6}$/i.test(val)) return val;
        const intVal = parseInt(val, 10);
        if (!Number.isSafeInteger(intVal) || intVal < 0 || intVal > 0xffffff) return "#ffffff";
        return "#" + intVal.toString(16).padStart(6, "0");
    }

    // ================== DATA FETCHING & CONTINUOUS CONNECTION ==================
    let isFetching = false;

    async function fetchSyncData() {
        if (isFetching) return;
        isFetching = true;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        try {
            const response = await fetch("/api/sync", { signal: controller.signal, cache: "no-store" });
            if (!response.ok) throw new Error("API HTTP " + response.status);
            const data = await response.json();
            if (!data || typeof data !== "object") throw new Error("Некорректный ответ API");
            globalData = data;
            const online = data.bot_online === true;
            updateStatusBadge(online, data.last_sync, data.is_cached, data.diagnostic);
            updateStatsOverview(data.stats, data.users);
            syncCurrentUserData();
            renderActiveView();
            if (online && Date.now() - lastNewsFetchAt > 60000) {
                lastNewsFetchAt = Date.now();
                fetchNews();
            }
        } catch (error) {
            // Keep the previous snapshot available, but fail closed for transactions.
            if (globalData) globalData = { ...globalData, bot_online: false, is_cached: true };
            updateStatusBadge(false, 0, true);
            renderActiveView();
            console.warn("[SYNC] API временно недоступен:", error.message);
        } finally {
            clearTimeout(timeoutId);
            isFetching = false;
        }
    }

    function syncCurrentUserData() {
        if (!currentUser || !globalData || !globalData.users) return;
        const fresh = globalData.users.find(u => snowflake(u.user_id) === snowflake(currentUser.user_id));
        if (fresh) {
            currentUser = { ...currentUser, ...fresh };
            try {
                localStorage.setItem("kreit_auth_user", JSON.stringify(currentUser));
            } catch (e) {}
            renderAuthHeroBanner();
        }
    }

    // Кастомный баннер пользователя (загружается через бота) как фон hero-секции
    function applyHeroBannerImage(hero) {
        const oldLayer = document.getElementById("hero-banner-layer");
        if (oldLayer) oldLayer.remove();

        const bannerUrl = currentUser && currentUser.banner_url;
        if (!bannerUrl) return;

        const layer = document.createElement("div");
        layer.id = "hero-banner-layer";
        layer.style.backgroundImage = `url("${bannerUrl}")`;
        hero.insertBefore(layer, hero.firstChild);
    }

    function renderAuthHeroBanner() {
        const hero = document.getElementById("auth-user-hero");
        const loginBtn = document.getElementById("btn-open-login");
        const loginLabel = document.getElementById("btn-login-label");
        if (!hero) return;

        if (!currentUser) {
            hero.style.display = "none";
            if (loginBtn) loginBtn.classList.remove("logged-in");
            if (loginLabel) loginLabel.innerText = needsFreshLogin ? "ВОЙТИ СНОВА" : "ВОЙТИ";
            return;
        }

        const hex = getGenColorHex(currentUser.gen_color_value);
        hero.style.display = "block";
        hero.style.setProperty("--user-hero-color", hex);

        // Кастомный баннер пользователя как фон hero-секции
        applyHeroBannerImage(hero);
        const hasSession = Boolean(currentUser.site_token);
        if (loginBtn) loginBtn.classList.toggle("logged-in", hasSession);
        if (loginLabel) loginLabel.innerText = hasSession
            ? (currentUser.display_name || currentUser.username || "ПРОФИЛЬ")
            : "ВОЙТИ";

        const genNum = currentUser.gen_number || "—";
        const genBig = document.getElementById("auth-hero-gen-big");
        if (genBig) {
            genBig.innerHTML = `GEN ${escapeHtml(genNum)}`;
            genBig.style.color = hex;
            genBig.style.textShadow = `0 0 25px ${hex}`;
        }

        const nameEl = document.getElementById("auth-hero-name");
        if (nameEl) nameEl.innerText = currentUser.display_name || currentUser.username || "Пользователь";

        const loginEl = document.getElementById("auth-hero-login");
        if (loginEl) loginEl.innerText = `@${currentUser.site_username || currentUser.discord_username || currentUser.username}`;

        const colorEl = document.getElementById("auth-hero-color");
        if (colorEl) {
            colorEl.innerText = currentUser.gen_color || "Цвет GEN";
            colorEl.style.color = hex;
        }

        const avatarEl = document.getElementById("auth-hero-avatar");
        if (avatarEl) {
            avatarEl.src = currentUser.avatar_url || "https://cdn.discordapp.com/embed/avatars/0.png";
            avatarEl.style.borderColor = hex;
            avatarEl.style.boxShadow = `0 0 20px ${hex}88`;
        }

        const coinsEl = document.getElementById("auth-hero-coins");
        if (coinsEl) coinsEl.innerText = `${formatNumber(currentUser.coins)} G.COIN`;

        const starsEl = document.getElementById("auth-hero-stars");
        if (starsEl) starsEl.innerText = `${formatStars(currentUser.stars)} ⭐`;

        const voiceEl = document.getElementById("auth-hero-voice");
        if (voiceEl) {
            const vMins = currentUser.voice_minutes || 0;
            const h = Math.floor(vMins / 60);
            const m = vMins % 60;
            voiceEl.innerText = `${h} ч ${m} мин`;
        }

        const factorEl = document.getElementById("auth-hero-factor-num");
        if (factorEl) factorEl.innerText = `${parseFloat(currentUser.factor || 60).toFixed(1)} / 120`;

        const shieldEl = document.getElementById("auth-hero-shield");
        if (shieldEl) shieldEl.src = getShieldPath(currentUser.factor);

        const lvlEl = document.getElementById("auth-hero-level");
        if (lvlEl) {
            const streak = currentUser.activity_streak_days || 0;
            lvlEl.innerText = `LVL ${currentUser.level || 1} • 🔥 ${streak} дн.`;
        }
    }

    function updateStatusBadge(isOnline, lastSync, isCached, diagnostic) {
        const badge = document.getElementById("bot-status-badge");
        const statusText = document.getElementById("bot-status-text");
        const syncTimer = document.getElementById("sync-timer-text");

        badge.title = diagnostic || (isOnline ? "Соединение с Discord-ботом активно" : "Связь с ботом недоступна");
        if (isOnline) {
            badge.className = "status-pill online";
            statusText.innerText = "БОТ В СЕТИ";
            syncTimer.innerText = "• каждые 5 сек";
        } else {
            badge.className = "status-pill offline";
            statusText.innerText = "БОТ ОФФЛАЙН";
            syncTimer.innerText = "• Покупки закрыты";
        }
    }

    function updateStatsOverview(stats, users) {
        if (!stats) stats = {};
        const totalUsers = stats.total_users || (users ? users.length : 0);
        const totalCoins = stats.total_coins || 0;
        const totalStars = stats.total_stars || 0.0;
        const totalVoice = stats.total_voice_minutes || 0;

        document.getElementById("stat-users").innerText = formatNumber(totalUsers);
        document.getElementById("stat-coins").innerText = formatNumber(totalCoins);
        document.getElementById("stat-stars").innerText = formatStars(totalStars) + " ⭐";
        document.getElementById("stat-voice").innerText = Math.floor(totalVoice / 60) + " ч";
    }

    // ================== VIEWS ROUTER ==================
    function renderActiveView() {
        const kreitSubnav = document.getElementById("kreit-subnav");
        if (kreitSubnav) kreitSubnav.style.display = currentTab === "kreit" ? "flex" : "none";

        let visibleView = currentTab === "kreit" ? currentKreitView : currentTab;
        const app = document.querySelector(".app-container");
        if (app) {
            app.dataset.activeTab = currentTab;
            app.dataset.activeView = visibleView;
        }
        document.querySelectorAll(".view-section").forEach(section => {
            section.classList.toggle("active", section.id === "view-" + visibleView);
        });
        document.querySelectorAll(".tab-btn").forEach(button =>
            button.setAttribute("aria-pressed", String(button.dataset.tab === currentTab)));
        document.querySelectorAll(".kreit-subnav-btn").forEach(button =>
            button.setAttribute("aria-pressed", String(button.dataset.kreitView === currentKreitView)));

        if (globalData && visibleView === "leaderboard") renderLeaderboard();
        if (globalData && visibleView === "users") renderUsersCatalog();
        if (globalData && visibleView === "market") renderMarket();
        if (visibleView === "profile") renderProfileView();
        if (currentTab === "shop") renderShopView();
        if (currentTab === "case") renderCaseView();
    }

    function renderProfileView() {
        const guestLock = document.getElementById("profile-guest-lock");
        const profileContent = document.getElementById("profile-auth-content");
        if (!currentUser) {
            guestLock.style.display = "grid";
            profileContent.style.display = "none";
            return;
        }

        guestLock.style.display = "none";
        profileContent.style.display = "block";
        const details = [
            ["Discord", currentUser.display_name || currentUser.username],
            ["Discord ID", currentUser.user_id],
            ["Псевдоним сайта", currentUser.site_username],
            ["GEN", currentUser.gen_number],
            ["Расцветка GEN", currentUser.gen_color],
            ["G.COIN", formatNumber(currentUser.coins)],
            ["STARS", formatStars(currentUser.stars)],
            ["Уровень / XP", `LVL ${currentUser.level || 1} / ${formatNumber(currentUser.experience)}`],
            ["Сообщения", formatNumber(currentUser.messages_count)],
            ["Голосовая активность", `${Math.floor((currentUser.voice_minutes || 0) / 60)} ч ${(currentUser.voice_minutes || 0) % 60} мин`],
            ["Фактор доверия", `${parseFloat(currentUser.factor || 60).toFixed(1)} / 120`],
            ["Репутация", currentUser.reputation],
            ["Серия активности", `${currentUser.activity_streak_days || 0} дн.`],
            ["Кейсы", currentUser.cases_count || 0],
            ["Steam", currentUser.steam_nickname || currentUser.steam_id],
            ["FACEIT", currentUser.faceit_nickname || (currentUser.faceit_level ? `уровень ${currentUser.faceit_level}` : "")],
            ["Дата регистрации", currentUser.registered ? "Аккаунт GENY активен" : ""],
        ].filter(entry => entry[1] !== undefined && entry[1] !== null && entry[1] !== "");

        document.getElementById("profile-details-grid").innerHTML = details.map(([label, value]) => `
            <div class="profile-detail-card">
                <span>${escapeHtml(label)}</span>
                <strong>${escapeHtml(value)}</strong>
            </div>
        `).join("");

        const roles = currentUser.discord_roles || [];
        document.getElementById("profile-roles").innerHTML = renderInventoryItems(
            roles.map(name => ({ name })), "Нет ролей"
        );
        document.getElementById("profile-presents").innerHTML = renderInventoryItems(
            currentUser.all_presents || currentUser.equipped_presents || [], "Подарков пока нет"
        );
        document.getElementById("profile-skins").innerHTML = renderInventoryItems(
            currentUser.skins || [], "Скинов пока нет"
        );
    }

    function renderInventoryItems(items, emptyMessage) {
        if (!items.length) return `<div class="inventory-empty">${escapeHtml(emptyMessage)}</div>`;
        return items.map(item => {
            const name = item.name || item.present_name || item.skin_name || "Предмет";
            const detail = item.skin_name ? "Кейс-дроп" : (item.equipped ? "Надет" : "В коллекции");
            return `<div class="inventory-item-card"><span class="inventory-item-icon">${item.skin_name ? "✦" : "◇"}</span><div><strong>${escapeHtml(name)}</strong><small>${escapeHtml(detail)}</small></div></div>`;
        }).join("");
    }

    function renderShopView() {
        const hasSession = Boolean(currentUser && currentUser.site_token);
        const isOnline = Boolean(globalData && globalData.bot_online);
        document.getElementById("shop-guest-lock").style.display = hasSession ? "none" : "grid";
        document.getElementById("shop-offline-lock").style.display = hasSession && !isOnline ? "grid" : "none";
        document.getElementById("shop-auth-content").style.display = hasSession && isOnline ? "block" : "none";

        if (!hasSession || !isOnline) return;
        document.getElementById("shop-balance-coins").innerText = `${formatNumber(currentUser.coins)} G.COIN`;
        document.getElementById("shop-balance-stars").innerText = `${formatStars(currentUser.stars)} STARS`;
        if (shopCatalog) {
            renderProductGrid("shop-gen-grid", "gen", shopCatalog.gen || []);
            renderProductGrid("shop-role-grid", "role", shopCatalog.roles || []);
            renderProductGrid("shop-present-grid", "present", shopCatalog.presents || []);
            document.getElementById("shop-catalog-message").innerText = "";
        } else if (!shopCatalogLoading && Date.now() - lastShopCatalogAttemptAt > 15000) {
            loadShopCatalog();
        }
    }

    async function loadShopCatalog() {
        shopCatalogLoading = true;
        lastShopCatalogAttemptAt = Date.now();
        const message = document.getElementById("shop-catalog-message");
        if (message) message.innerText = "Загружаем каталог бота…";
        try {
            const response = await fetch("/api/shop");
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Каталог временно недоступен");
            shopCatalog = data;
            renderShopView();
        } catch (error) {
            if (message) message.innerText = error.message || "Не удалось загрузить каталог";
        } finally {
            shopCatalogLoading = false;
        }
    }

    function renderProductGrid(containerId, kind, products) {
        const container = document.getElementById(containerId);
        if (!container) return;
        if (!products.length) {
            container.innerHTML = `<div class="inventory-empty">Сейчас нет доступных товаров</div>`;
            return;
        }
        container.innerHTML = products.map(product => {
            const currencies = Object.entries(product.prices || {});
            const currencyOptions = currencies.map(([currency, price]) =>
                `<option value="${escapeHtml(currency)}">${currency === "STARS" ? formatStars(price) : formatNumber(price)} ${escapeHtml(currency)}</option>`
            ).join("");
            return `
                <article class="store-product-card">
                    <div class="store-product-icon">${kind === "gen" ? "🧬" : kind === "role" ? "◈" : "🎁"}</div>
                    <h3>${escapeHtml(product.name)}</h3>
                    <p>${escapeHtml(product.description || "")}</p>
                    <label class="product-currency-label">Оплата
                        <select class="product-currency">${currencyOptions}</select>
                    </label>
                    <button class="product-buy-button" data-kind="${kind}" data-product-id="${escapeHtml(product.id)}">КУПИТЬ <span>↗</span></button>
                </article>
            `;
        }).join("");
    }

    async function fetchNews() {
        if (newsLoading) return;
        if (!globalData || !globalData.bot_online) {
            const content = document.getElementById("news-content");
            if (content) content.innerText = "Новости доступны после подключения Discord-бота.";
            return;
        }
        newsLoading = true;
        try {
            const response = await fetch("/api/news");
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Не удалось загрузить новости");
            newsItems = data.items || [];
            newsIndex = 0;
            renderNews();
        } catch (error) {
            const content = document.getElementById("news-content");
            if (content) content.innerText = error.message || "Новости временно недоступны.";
        } finally {
            newsLoading = false;
        }
    }

    function renderNews() {
        const content = document.getElementById("news-content");
        const counter = document.getElementById("news-counter");
        if (!content || !counter) return;
        if (!newsItems.length) {
            content.innerText = "В канале пока нет новостей.";
            counter.innerText = "0 / 0";
            return;
        }

        const item = newsItems[newsIndex];
        const date = new Date(item.created_at);
        const dateLabel = Number.isNaN(date.getTime()) ? "" : date.toLocaleString("ru-RU");
        content.innerHTML = `
            <div class="news-message">
                <span class="news-author">${escapeHtml(item.author || "GENY NETWORK")}</span>
                <time>${escapeHtml(dateLabel)}</time>
                <p>${escapeHtml(item.content || "")}</p>
            </div>
        `;
        counter.innerText = `${newsIndex + 1} / ${newsItems.length}`;
    }

    function renderCaseView() {
        const hasSession = Boolean(currentUser && currentUser.site_token);
        const isOnline = Boolean(globalData && globalData.bot_online);
        document.getElementById("case-guest-lock").style.display = hasSession ? "none" : "grid";
        document.getElementById("case-offline-lock").style.display = hasSession && !isOnline ? "grid" : "none";
        document.getElementById("case-auth-content").style.display = hasSession && isOnline ? "block" : "none";
        document.getElementById("btn-open-case").disabled = !hasSession || !isOnline || isCaseOpening;
        if (hasSession) {
            document.getElementById("case-user-count").innerText = `${currentUser.cases_count || 0}`;
            document.getElementById("case-user-coins").innerText = `${formatNumber(currentUser.coins)} G.COIN`;
        }
    }

    function createRequestId() {
        if (window.crypto && typeof window.crypto.randomUUID === "function") {
            return window.crypto.randomUUID();
        }
        return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    }

    // Авторизация только через настроенный сервер сайта.
    async function postLogin(payload) {
        let response;
        try {
            response = await fetch("/api/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
        } catch (error) {
            throw new Error("Нет связи с сервером. Повторите попытку после подключения бота.");
        }
        const result = await response.json().catch(() => null);
        if (!response.ok || !result || result.success !== true) {
            return { success: false, error: result && result.error ? result.error : "Вход недоступен. HTTP " + response.status };
        }
        return result;
    }

    async function submitShopPurchase(button) {
        if (!currentUser || !currentUser.site_token) {
            document.getElementById("btn-open-login").click();
            return;
        }
        if (!globalData || !globalData.bot_online) {
            document.getElementById("shop-catalog-message").innerText = "Бот офлайн. Покупки закрыты.";
            renderShopView();
            return;
        }

        const card = button.closest(".store-product-card");
        const currencySelect = card.querySelector(".product-currency");
        const payload = {
            request_id: createRequestId(),
            kind: button.dataset.kind,
            product_id: button.dataset.productId,
            currency: currencySelect ? currencySelect.value : "G.COIN",
        };
        button.disabled = true;
        button.innerText = "ОБРАБОТКА…";
        const message = document.getElementById("shop-catalog-message");
        message.innerText = "";
        try {
            const response = await fetch("/api/shop", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${currentUser.site_token}`,
                },
                body: JSON.stringify(payload),
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.error || "Покупка не выполнена");
            if (result.user) currentUser = { ...currentUser, ...result.user };
            if (result.gen) {
                currentUser.gen_number = result.gen.number;
                currentUser.gen_color = result.gen.color;
            }
            localStorage.setItem("kreit_auth_user", JSON.stringify(currentUser));
            message.innerText = result.message || "Покупка выполнена";
            renderAuthHeroBanner();
            renderShopView();
            await fetchSyncData();
        } catch (error) {
            message.innerText = error.message || "Не удалось выполнить покупку";
        } finally {
            button.disabled = false;
            button.innerHTML = `КУПИТЬ <span>↗</span>`;
        }
    }

    async function spinCase() {
        if (isCaseOpening) return;
        const button = document.getElementById("btn-open-case");
        const message = document.getElementById("case-message");
        if (!currentUser || !currentUser.site_token) {
            document.getElementById("btn-open-login").click();
            return;
        }
        if (!globalData || !globalData.bot_online) {
            renderCaseView();
            return;
        }

        isCaseOpening = true;
        button.disabled = true;
        message.innerText = "Связываемся с ботом и проверяем баланс…";
        try {
            const response = await fetch("/api/cases/open", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${currentUser.site_token}`,
                },
                body: JSON.stringify({ request_id: createRequestId() }),
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.error || "Не удалось открыть кейс");

            if (result.user) currentUser = { ...currentUser, ...result.user };
            localStorage.setItem("kreit_auth_user", JSON.stringify(currentUser));
            message.innerText = result.message || "Рулетка запущена";
            renderCaseView();
            await animateCaseResult(result.skin);
            await fetchSyncData();
            document.getElementById("case-win-skin-name").innerText = result.skin.name;
            document.getElementById("case-win-price").innerText = `Внутренняя оценка: ${formatStars(result.skin.price_usdf)} USDF`;
            document.getElementById("case-win-modal").classList.add("active");
        } catch (error) {
            message.innerText = error.message || "Не удалось открыть кейс";
        } finally {
            isCaseOpening = false;
            renderCaseView();
        }
    }

    function animateCaseResult(skin) {
        const wrapper = document.getElementById("roulette-wrapper");
        const track = document.getElementById("roulette-track");
        const fillerNames = ["Mystery Drop", "GENY Relic", "Rare Skin", "Neon Item", "Case Token"];
        const winningIndex = 38;
        track.style.transition = "none";
        track.style.transform = "translateX(0)";
        track.innerHTML = Array.from({ length: 48 }, (_, index) => {
            const name = index === winningIndex ? skin.name : fillerNames[index % fillerNames.length];
            const winning = index === winningIndex ? " roulette-card-winning" : "";
            return `<div class="roulette-card${winning}"><span>✦</span><strong>${escapeHtml(name)}</strong></div>`;
        }).join("");
        wrapper.style.display = "block";

        return new Promise(resolve => {
            requestAnimationFrame(() => requestAnimationFrame(() => {
                const winningCard = track.children[winningIndex];
                const offset = winningCard.offsetLeft + winningCard.offsetWidth / 2 - wrapper.clientWidth / 2;
                track.style.transition = "transform 5.2s cubic-bezier(.08,.72,.08,1)";
                track.style.transform = `translateX(-${Math.max(0, offset)}px)`;
                window.setTimeout(resolve, 5600);
            }));
        });
    }

    // ================== LEADERBOARD ==================
    function renderLeaderboard() {
        const list = (globalData.leaderboard && globalData.leaderboard[currentLeaderFilter]) || [];
        const podiumContainer = document.getElementById("podium-section");
        const tableBody = document.getElementById("leaderboard-rows");

        if (list.length === 0) {
            podiumContainer.innerHTML = "";
            tableBody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 30px;">Пока нет данных для отображения</td></tr>`;
            return;
        }

        // Top 3 Podium
        const top1 = list[0];
        const top2 = list[1];
        const top3 = list[2];

        function getScoreString(u) {
            if (!u) return "";
            if (currentLeaderFilter === "coins") return `${formatNumber(u.coins)} G.COIN`;
            if (currentLeaderFilter === "stars") return `${formatStars(u.stars)} STARS`;
            if (currentLeaderFilter === "factor") return `🛡️ ${parseFloat(u.factor || 60).toFixed(1)} / 120`;
            if (currentLeaderFilter === "level") return `LVL ${u.level || 1} (${u.experience || 0} XP)`;
            if (currentLeaderFilter === "voice") return `🎤 ${Math.floor((u.voice_minutes || 0) / 60)} ч ${u.voice_minutes % 60} мин`;
            return `${formatNumber(u.coins)} G.COIN`;
        }

        function buildPedestalColumn(user, rank) {
            if (!user) {
                return `<div class="podium-column empty"></div>`;
            }
            const hex = getGenColorHex(user.gen_color_value);
            const score = getScoreString(user);
            const name = user.display_name || user.username || "Пользователь";
            const genNum = user.gen_number || "—";
            const avatarUrl = user.avatar_url || "https://cdn.discordapp.com/embed/avatars/0.png";

            const isMe = Boolean(currentUser && snowflake(currentUser.user_id) === snowflake(user.user_id));
            const meBadge = isMe ? `<span class="current-user-badge">✨ ЭТО ВЫ</span>` : "";
            const meClass = isMe ? " is-current-user" : "";

            let rankClass = "second";
            let rankNum = "02";
            let rankPill = "🥈 2 МЕСТО";
            let rankLabel = "2ND PLACE";
            let crownIcon = "🥈";

            if (rank === 1) {
                rankClass = "first";
                rankNum = "01";
                rankPill = "👑 ЧЕМПИОН";
                rankLabel = "1ST PLACE";
                crownIcon = "🥇";
            } else if (rank === 3) {
                rankClass = "third";
                rankNum = "03";
                rankPill = "🥉 3 МЕСТО";
                rankLabel = "3RD PLACE";
                crownIcon = "🥉";
            }

            return `
                <div class="podium-column ${rankClass}${meClass}" data-user-id="${snowflake(user.user_id)}" role="button" tabindex="0" aria-label="Открыть профиль ${escapeHtml(name)}">
                    <div class="podium-card">
                        <div class="podium-badge-wrapper">
                            <span class="podium-rank-pill">${rankPill}</span>
                        </div>
                        <div class="podium-avatar-wrapper">
                            <div class="avatar-cyber-ring" style="--ring-color: ${hex};">
                                <img src="${escapeHtml(avatarUrl)}" class="podium-avatar" style="border-color: ${hex};" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'">
                            </div>
                            <div class="avatar-rank-disc">${crownIcon}</div>
                        </div>
                        <div class="podium-name" title="${escapeHtml(name)}">${escapeHtml(name)} ${meBadge}</div>
                        <div class="podium-gen-badge" style="color: ${hex}; border-color: ${hex}55; background: ${hex}18;">
                            <span class="gen-dot" style="background: ${hex};"></span>
                            GEN ${escapeHtml(genNum)}
                        </div>
                        <div class="podium-score-box">
                            <div class="podium-score-val">${score}</div>
                        </div>
                    </div>
                    <div class="pedestal-stand">
                        <div class="pedestal-top-plate"></div>
                        <div class="pedestal-pillar">
                            <div class="pedestal-cyber-grid"></div>
                            <div class="pedestal-watermark">${rankNum}</div>
                            <div class="pedestal-rank-label">${rankLabel}</div>
                            <div class="pedestal-light-bar"></div>
                        </div>
                    </div>
                </div>
            `;
        }

        let podiumHtml = "";
        podiumHtml += buildPedestalColumn(top2, 2);
        podiumHtml += buildPedestalColumn(top1, 1);
        podiumHtml += buildPedestalColumn(top3, 3);
        podiumContainer.innerHTML = podiumHtml;

        // Table for ranks 4+
        const remaining = list.slice(3);
        if (remaining.length === 0) {
            tableBody.innerHTML = "";
            return;
        }

        tableBody.innerHTML = remaining.map((u, idx) => {
            const rank = idx + 4;
            const hex = getGenColorHex(u.gen_color_value);
            const shieldImg = getShieldPath(u.factor);
            const isMe = Boolean(currentUser && snowflake(currentUser.user_id) === snowflake(u.user_id));
            const rowClass = isMe ? ' class="is-current-user"' : "";
            const meBadge = isMe ? `<span class="current-user-badge">✨ ВЫ</span>` : "";

            return `
                <tr${rowClass} data-user-id="${snowflake(u.user_id)}" tabindex="0" aria-label="Открыть профиль ${escapeHtml(u.display_name || u.username || "Пользователь")}">
                    <td class="mono-val" style="color: var(--text-muted); width: 60px;">#${rank}</td>
                    <td>
                        <div class="user-title-cell">
                            <img src="${escapeHtml(u.avatar_url || "/assets/server_icon.png")}" class="table-user-av" style="border-color: ${hex}">
                            <div>
                                <div class="table-user-name">${escapeHtml(u.display_name || u.username)} ${meBadge}</div>
                                <div class="table-user-sub">${escapeHtml(u.gen_color || "Цвет GEN")}</div>
                            </div>
                        </div>
                    </td>
                    <td>
                        <span class="badge-tag" style="border-color: ${hex}; color: ${hex};">GEN ${escapeHtml(u.gen_number || "—")}</span>
                    </td>
                    <td>
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <img src="${shieldImg}" style="width: 20px; height: 20px;">
                            <span class="mono-val">${parseFloat(u.factor || 60).toFixed(1)}</span>
                        </div>
                    </td>
                    <td class="right mono-val" style="color: #ffffff;">${formatNumber(u.coins)}</td>
                    <td class="right mono-val" style="font-weight: 700; color: var(--accent-gold);">${getScoreString(u)}</td>
                </tr>
            `;
        }).join("");
    }

    // ================== USERS CATALOG ==================
    function renderUsersCatalog() {
        const grid = document.getElementById("users-grid");
        let users = globalData.users ? [...globalData.users] : [];

        // Filter by search
        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            users = users.filter(u =>
                (u.username && u.username.toLowerCase().includes(q)) ||
                (u.display_name && u.display_name.toLowerCase().includes(q)) ||
                (u.gen_number && String(u.gen_number).toLowerCase().includes(q))
            );
        }

        // Filter by color
        if (selectedColor !== "all") {
            users = users.filter(u =>
                u.gen_color && u.gen_color.toLowerCase().includes(selectedColor)
            );
        }

        // Sort
        if (sortBy === "stars") {
            users.sort((a, b) => (parseFloat(b.stars) || 0) - (parseFloat(a.stars) || 0));
        } else if (sortBy === "factor") {
            users.sort((a, b) => (parseFloat(b.factor) || 0) - (parseFloat(a.factor) || 0));
        } else if (sortBy === "level") {
            users.sort((a, b) => (parseInt(b.level) || 0) - (parseInt(a.level) || 0));
        } else if (sortBy === "voice") {
            users.sort((a, b) => (parseInt(b.voice_minutes) || 0) - (parseInt(a.voice_minutes) || 0));
        } else {
            users.sort((a, b) => (parseInt(b.coins) || 0) - (parseInt(a.coins) || 0));
        }

        if (users.length === 0) {
            grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 48px 0; font-size: 16px;">Пользователи не найдены</div>`;
            return;
        }

        grid.innerHTML = users.map(u => {
            const hex = getGenColorHex(u.gen_color_value);
            const shieldImg = getShieldPath(u.factor);
            const presents = u.equipped_presents || [];

            const isMe = Boolean(currentUser && snowflake(currentUser.user_id) === snowflake(u.user_id));
            const meClass = isMe ? " is-current-user" : "";
            const meBadge = isMe ? `<span class="current-user-badge">✨ ВЫ</span>` : "";

            let presentsHtml = "";
            for (let i = 0; i < 5; i++) {
                if (i < presents.length) {
                    presentsHtml += `<div class="p-slot"><span title="${escapeHtml(presents[i].name)}">🎁</span></div>`;
                } else {
                    presentsHtml += `<div class="p-slot empty">+</div>`;
                }
            }

            return `
                <div class="user-widget-horizontal${meClass}" data-user-id="${snowflake(u.user_id)}" tabindex="0" aria-label="Открыть профиль ${escapeHtml(u.display_name || u.username || "Пользователь")}" style="--user-glow: ${hex}; border-left: 4px solid ${hex};">
                    <div class="uwh-left">
                        <img src="${escapeHtml(u.avatar_url || "/assets/server_icon.png")}" class="uwh-avatar" style="border: 2px solid ${hex};">
                        <div class="uwh-user-meta">
                            <div class="uwh-username">${escapeHtml(u.display_name || u.username)} ${meBadge}</div>
                            <div class="uwh-gen-row">
                                <span class="badge-tag" style="border-color: ${hex}; color: ${hex};">GEN ${escapeHtml(u.gen_number || "—")}</span>
                                <span class="uwh-color-name">${escapeHtml(u.gen_color || "Цвет GEN")}</span>
                            </div>
                        </div>
                    </div>

                    <div class="uwh-center">
                        <div class="uwh-metrics-group">
                            <div class="uwh-metric">
                                <span class="uwh-metric-label">G.COIN</span>
                                <span class="uwh-metric-val mono-val" style="color: #ffffff; text-shadow: 0 0 12px rgba(255,255,255,0.35);">🪙 ${formatNumber(u.coins)}</span>
                            </div>
                            <div class="uwh-metric">
                                <span class="uwh-metric-label">STARS</span>
                                <span class="uwh-metric-val mono-val" style="color: #ffffff; text-shadow: 0 0 12px rgba(255,255,255,0.35);">⭐ ${formatStars(u.stars)}</span>
                            </div>
                            <div class="uwh-metric">
                                <span class="uwh-metric-label">УРОВЕНЬ</span>
                                <span class="uwh-metric-val mono-val">LVL ${u.level || 1}</span>
                            </div>
                        </div>
                        <div class="uwh-presents-group">
                            <span class="uwh-metric-label">ПОДАРКИ</span>
                            <div class="presents-row">${presentsHtml}</div>
                        </div>
                    </div>

                    <div class="uwh-right">
                        <div class="uwh-factor-box" title="Фактор доверия: ${parseFloat(u.factor || 60).toFixed(1)} / 120">
                            <img src="${shieldImg}" style="width: 22px; height: 22px;">
                            <span class="mono-val" style="font-size: 13px; font-weight: 700;">${parseFloat(u.factor || 60).toFixed(1)}</span>
                        </div>
                        <div class="uwh-button-open">
                            <span>ПРОФИЛЬ</span>
                            <span class="uwh-chevron">➔</span>
                        </div>
                    </div>
                </div>
            `;
        }).join("");
    }

    // ================== MARKET VIEW ==================
    function renderMarket() {
        const container = document.getElementById("market-lots-grid");
        const lots = globalData.market || [];

        if (lots.length === 0) {
            container.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 50px; font-size: 16px;">На бирже BOURSE пока нет активных лотов</div>`;
            return;
        }

        container.innerHTML = lots.map((l, idx) => {
            return `
                <div class="user-card">
                    <div style="display: flex; justify-content: space-between; align-items: center;">
                        <span style="font-size: 12px; color: var(--accent-blue); font-weight: 800;">ЛОТ #${idx + 1}</span>
                        <span style="font-size: 18px; color: var(--accent-gold); font-weight: 800;">⭐ ${formatStars(l.price)}</span>
                    </div>
                    <div style="font-size: 18px; font-weight: 700; color: #ffffff;">${escapeHtml(l.item_name || "GEN Номер")}</div>
                    <div style="font-size: 13px; color: var(--text-secondary);">${escapeHtml(l.seller_name || "Игрок")}</div>
                </div>
            `;
        }).join("");
    }

    // ================== USER MODAL ==================
    window.KREIT = {
        openUserModal: function (userId) {
            if (!globalData || !globalData.users) return;
            const id = snowflake(userId);
            if (!id) return;
            const u = globalData.users.find(x => snowflake(x.user_id) === id);
            if (!u) return;

            const hex = getGenColorHex(u.gen_color_value);
            const shieldImg = getShieldPath(u.factor);
            const factor = parseFloat(u.factor || 60).toFixed(1);

            document.getElementById("modal-avatar").src = u.avatar_url;
            document.getElementById("modal-avatar").style.borderColor = hex;
            document.getElementById("modal-avatar").style.boxShadow = `0 0 30px ${hex}`;
            document.getElementById("modal-username").innerText = u.display_name || u.username;
            document.getElementById("modal-gen").innerText = `GEN ${u.gen_number || "—"}`;
            document.getElementById("modal-gen").style.color = hex;
            document.getElementById("modal-color-name").innerText = u.gen_color || "Базовый";

            document.getElementById("modal-coins").innerText = `${formatNumber(u.coins)} G.COIN`;
            document.getElementById("modal-stars").innerText = `${formatStars(u.stars)} STARS`;
            document.getElementById("modal-level").innerText = `Уровень ${u.level || 1} (${u.experience || 0} XP)`;

            document.getElementById("modal-factor-num").innerText = `${factor} / 120`;
            document.getElementById("modal-factor-shield").src = shieldImg;
            document.getElementById("modal-factor-bar").style.width = Math.min(100, (parseFloat(factor) / 120) * 100) + "%";

            // Voice & Messages
            const vMins = u.voice_minutes || 0;
            const hours = Math.floor(vMins / 60);
            const mins = vMins % 60;
            document.getElementById("modal-voice").innerText = `${hours} ч ${mins} мин`;
            document.getElementById("modal-messages").innerText = `${formatNumber(u.messages_count || 0)}`;

            // Presents
            const presents = u.equipped_presents || [];
            const presBox = document.getElementById("modal-presents-container");
            if (presents.length === 0) {
                presBox.innerHTML = `<span style="color: var(--text-muted); font-size: 13px;">Нет надетых подарков</span>`;
            } else {
                presBox.innerHTML = presents.map(p => `
                    <div style="background: rgba(20, 28, 48, 0.85); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 12px; padding: 10px 14px; display: flex; align-items: center; gap: 10px;">
                        <span style="font-size: 22px;">🎁</span>
                        <div>
                            <div style="font-size: 13px; font-weight: 700; color: #ffffff;">${escapeHtml(p.name)}</div>
                            <div style="font-size: 11px; color: var(--accent-gold); font-weight: 600;">⭐ ${p.price_usdf} STARS</div>
                        </div>
                    </div>
                `).join("");
            }

            document.getElementById("user-profile-modal").classList.add("active");
        },

        closeUserModal: function () {
            document.getElementById("user-profile-modal").classList.remove("active");
        }
    };

    function escapeHtml(str) {
        if (!str) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    // ================== EVENT LISTENERS ==================
    document.addEventListener("DOMContentLoaded", () => {
        // User profile cards stay exact for 64-bit Discord IDs and support keyboard activation.
        document.addEventListener("click", event => {
            const target = event.target.closest("[data-user-id]");
            if (target && target.dataset.userId) window.KREIT.openUserModal(target.dataset.userId);
        });
        document.addEventListener("keydown", event => {
            if ((event.key === "Enter" || event.key === " ") && event.target.matches("[data-user-id]")) {
                event.preventDefault();
                window.KREIT.openUserModal(event.target.dataset.userId);
            }
        });
        // Initial auth check and hero banner render
        renderAuthHeroBanner();
        renderActiveView();

        // Tab switching
        document.querySelectorAll(".tab-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                currentTab = btn.dataset.tab;
                renderActiveView();
                window.scrollTo({top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
            });
        });

        document.querySelectorAll(".kreit-subnav-btn").forEach(button => {
            button.addEventListener("click", () => {
                document.querySelectorAll(".kreit-subnav-btn").forEach(item => item.classList.remove("active"));
                button.classList.add("active");
                currentKreitView = button.dataset.kreitView;
                currentTab = "kreit";
                document.querySelectorAll(".tab-btn").forEach(item => item.classList.toggle("active", item.dataset.tab === "kreit"));
                renderActiveView();
                window.scrollTo({top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
            });
        });

        document.querySelectorAll(".profile-login-button").forEach(button => {
            button.addEventListener("click", () => {
                const loginButton = document.getElementById("btn-open-login");
                if (loginButton) loginButton.click();
            });
        });

        document.getElementById("news-prev").addEventListener("click", () => {
            if (!newsItems.length) return;
            newsIndex = (newsIndex - 1 + newsItems.length) % newsItems.length;
            renderNews();
        });
        document.getElementById("news-next").addEventListener("click", () => {
            if (!newsItems.length) return;
            newsIndex = (newsIndex + 1) % newsItems.length;
            renderNews();
        });

        document.getElementById("shop-catalog").addEventListener("click", event => {
            const button = event.target.closest(".product-buy-button");
            if (button) submitShopPurchase(button);
        });
        document.getElementById("btn-open-case").addEventListener("click", spinCase);

        // Leaderboard filter pills
        document.querySelectorAll(".pill-filter").forEach(pill => {
            pill.addEventListener("click", () => {
                document.querySelectorAll(".pill-filter").forEach(p => p.classList.remove("active"));
                pill.classList.add("active");
                currentLeaderFilter = pill.dataset.filter;
                renderLeaderboard();
            });
        });

        // Search
        const searchInput = document.getElementById("user-search-input");
        if (searchInput) {
            searchInput.addEventListener("input", (e) => {
                searchQuery = e.target.value.trim();
                renderUsersCatalog();
            });
        }

        // Color filter
        const colorSelect = document.getElementById("color-filter-select");
        if (colorSelect) {
            colorSelect.addEventListener("change", (e) => {
                selectedColor = e.target.value;
                renderUsersCatalog();
            });
        }

        // Sort selector
        const sortSelect = document.getElementById("sort-select");
        if (sortSelect) {
            sortSelect.addEventListener("change", (e) => {
                sortBy = e.target.value;
                renderUsersCatalog();
            });
        }

        // User profile modal backdrop close
        const modal = document.getElementById("user-profile-modal");
        if (modal) {
            modal.addEventListener("click", (e) => {
                if (e.target === modal) window.KREIT.closeUserModal();
            });
        }

        // ================== LOGIN MODAL & AUTH LISTENERS ==================
        const loginBtn = document.getElementById("btn-open-login");
        const loginModal = document.getElementById("login-modal");
        const closeLoginBtn = document.getElementById("btn-close-login");
        const loginForm = document.getElementById("login-form");
        const quickCodeForm = document.getElementById("quick-code-form");
        const loginErrorMsg = document.getElementById("login-error-msg");
        const codeErrorMsg = document.getElementById("code-error-msg");
        const logoutBtn = document.getElementById("auth-hero-logout");
        const discordOauthBtn = document.getElementById("btn-discord-oauth");
        const uriInput = document.getElementById("uri-copy-input");
        const copyUriBtn = document.getElementById("btn-copy-uri");

        // Auth Tabs Switching (Password / Quick Code / Discord)
        document.querySelectorAll(".login-tab-btn").forEach(tabBtn => {
            tabBtn.addEventListener("click", () => {
                document.querySelectorAll(".login-tab-btn").forEach(b => b.classList.remove("active"));
                tabBtn.classList.add("active");
                const targetTab = tabBtn.dataset.authTab;

                document.querySelectorAll(".auth-tab-content").forEach(content => {
                    if (content.dataset.authContent === targetTab) {
                        content.style.display = "flex";
                        if (content.tagName === "FORM") content.style.display = "flex";
                        else content.style.display = "block";
                    } else {
                        content.style.display = "none";
                    }
                });

                if (targetTab === "password") {
                    const uInp = document.getElementById("login-username-input");
                    if (uInp) uInp.focus();
                } else if (targetTab === "code") {
                    const cInp = document.getElementById("quick-code-input");
                    if (cInp) cInp.focus();
                }
            });
        });

        // Set and Copy exact Redirect URI
        const currentRedirectUri = window.location.origin + window.location.pathname;
        if (uriInput) {
            uriInput.value = currentRedirectUri;
        }
        if (copyUriBtn && uriInput) {
            copyUriBtn.addEventListener("click", () => {
                navigator.clipboard.writeText(currentRedirectUri).then(() => {
                    copyUriBtn.innerText = "СКОПИРОВАНО! ✓";
                    setTimeout(() => { copyUriBtn.innerText = "КОПИРОВАТЬ"; }, 2000);
                }).catch(() => {
                    uriInput.select();
                    document.execCommand("copy");
                    copyUriBtn.innerText = "СКОПИРОВАНО! ✓";
                    setTimeout(() => { copyUriBtn.innerText = "КОПИРОВАТЬ"; }, 2000);
                });
            });
        }

        // Discord OAuth 2.0 Button click with exact redirect_uri
        if (discordOauthBtn) {
            discordOauthBtn.addEventListener("click", () => {
                const oauthUrl = `https://discord.com/oauth2/authorize?client_id=1524868127392010471&response_type=token&scope=identify&redirect_uri=${encodeURIComponent(currentRedirectUri)}`;
                window.location.href = oauthUrl;
            });
        }

        if (loginBtn && loginModal) {
            loginBtn.addEventListener("click", () => {
                if (currentUser && currentUser.site_token) {
                    const hero = document.getElementById("auth-user-hero");
                    if (hero) hero.scrollIntoView({ behavior: "smooth", block: "start" });
                } else {
                    if (loginErrorMsg) loginErrorMsg.style.display = "none";
                    if (codeErrorMsg) codeErrorMsg.style.display = "none";
                    loginModal.classList.add("active");
                    const userInp = document.getElementById("login-username-input");
                    if (userInp) userInp.focus();
                }
            });
        }

        if (closeLoginBtn && loginModal) {
            closeLoginBtn.addEventListener("click", () => {
                loginModal.classList.remove("active");
            });
        }

        if (loginModal) {
            loginModal.addEventListener("click", (e) => {
                if (e.target === loginModal) loginModal.classList.remove("active");
            });
        }

        if (logoutBtn) {
            logoutBtn.addEventListener("click", () => {
                currentUser = null;
                try {
                    localStorage.removeItem("kreit_auth_user");
                } catch (e) {}
                renderAuthHeroBanner();
                renderActiveView();
            });
        }

        // 1. Password login submit
        if (loginForm) {
            loginForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                const usernameInput = document.getElementById("login-username-input");
                const passwordInput = document.getElementById("login-password-input");
                const submitBtn = document.getElementById("btn-submit-login");

                const username = usernameInput ? usernameInput.value.trim() : "";
                const password = passwordInput ? passwordInput.value.trim() : "";

                if (!username || !password) return;

                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.innerText = "ПРОВЕРКА...";
                }
                if (loginErrorMsg) loginErrorMsg.style.display = "none";

                try {
                    const result = await postLogin({ username, password });
                    if (result.success && result.user && snowflake(result.user.user_id)) {
                        currentUser = { ...result.user, user_id: snowflake(result.user.user_id), site_token: result.token || null };
                        needsFreshLogin = false;
                        try {
                            localStorage.setItem("kreit_auth_user", JSON.stringify(currentUser));
                        } catch (e) {}

                        if (loginModal) loginModal.classList.remove("active");
                        if (loginForm) loginForm.reset();

                        renderAuthHeroBanner();
                        renderActiveView();
                    } else {
                        if (loginErrorMsg) {
                            loginErrorMsg.innerText = result.error || "Неверный юзернейм или пароль!";
                            loginErrorMsg.style.display = "block";
                        }
                    }
                } catch (err) {
                    if (loginErrorMsg) {
                        loginErrorMsg.innerText = err && err.message
                            ? err.message
                            : "Ошибка соединения с сервером. Попробуйте еще раз.";
                        loginErrorMsg.style.display = "block";
                    }
                } finally {
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        submitBtn.innerHTML = `<span>ВОЙТИ В СИСТЕМУ</span><span class="btn-arrow">→</span>`;
                    }
                }
            });
        }

        // 2. Quick Code login submit (/код)
        if (quickCodeForm) {
            quickCodeForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                const codeInput = document.getElementById("quick-code-input");
                const submitCodeBtn = document.getElementById("btn-submit-code");
                const code = codeInput ? codeInput.value.trim() : "";

                if (!code || code.length !== 6) return;

                if (submitCodeBtn) {
                    submitCodeBtn.disabled = true;
                    submitCodeBtn.innerText = "ПРОВЕРКА КОДА...";
                }
                if (codeErrorMsg) codeErrorMsg.style.display = "none";

                try {
                    const result = await postLogin({ quick_code: code });
                    if (result.success && result.user && snowflake(result.user.user_id)) {
                        currentUser = { ...result.user, user_id: snowflake(result.user.user_id), site_token: result.token || null };
                        needsFreshLogin = false;
                        try {
                            localStorage.setItem("kreit_auth_user", JSON.stringify(currentUser));
                        } catch (e) {}

                        if (loginModal) loginModal.classList.remove("active");
                        if (quickCodeForm) quickCodeForm.reset();

                        renderAuthHeroBanner();
                        renderActiveView();
                    } else {
                        if (codeErrorMsg) {
                            codeErrorMsg.innerText = result.error || "Неверный или просроченный код!";
                            codeErrorMsg.style.display = "block";
                        }
                    }
                } catch (err) {
                    if (codeErrorMsg) {
                        codeErrorMsg.innerText = err && err.message
                            ? err.message
                            : "Ошибка соединения. Убедитесь, что бот онлайн.";
                        codeErrorMsg.style.display = "block";
                    }
                } finally {
                    if (submitCodeBtn) {
                        submitCodeBtn.disabled = false;
                        submitCodeBtn.innerHTML = `<span>ВОЙТИ ПО КОДУ</span><span class="btn-arrow">⚡</span>`;
                    }
                }
            });
        }

        // ================== DISCORD OAUTH CALLBACK & URL 1-CLICK LOGIN ==================
        async function checkDiscordOAuthCallback() {
            const hash = window.location.hash.substring(1);
            if (!hash.includes("access_token=")) return false;

            const params = new URLSearchParams(hash);
            const accessToken = params.get("access_token");
            if (!accessToken) return false;

            try {
                const resp = await fetch("https://discord.com/api/users/@me", {
                    headers: { Authorization: `Bearer ${accessToken}` }
                });
                if (resp.ok) {
                    const discordUser = await resp.json();
                    const discordId = String(discordUser.id);
                    const discordName = String(discordUser.username || "").toLowerCase();

                    if (!globalData || !globalData.users) {
                        await fetchSyncData();
                    }

                    const matched = (globalData && globalData.users ? globalData.users : []).find(u =>
                        String(u.user_id) === discordId ||
                        String(u.discord_username || "").toLowerCase() === discordName ||
                        String(u.username || "").toLowerCase() === discordName
                    );

                    if (matched) {
                        // OAuth подтверждает личность, но выдаёт token только бот через /api/login.
                        // Пока бот не дал токен, сессия остаётся "гостевой" (без покупок).
                        currentUser = matched;
                        try {
                            localStorage.setItem("kreit_auth_user", JSON.stringify(currentUser));
                        } catch (e) {}

                        window.history.replaceState({}, document.title, window.location.pathname);
                        renderAuthHeroBanner();
                        renderActiveView();
                        return true;
                    }
                }
            } catch (e) {
                console.warn("[DISCORD_AUTH]", e);
            }
            return false;
        }

        async function checkUrlAutoLogin() {
            const urlParams = new URLSearchParams(window.location.search);
            const authUser = urlParams.get("auth_user") || urlParams.get("user") || urlParams.get("u");
            const authPass = urlParams.get("auth_pass") || urlParams.get("pass") || urlParams.get("p");
            const quickCode = urlParams.get("quick_code") || urlParams.get("code") || urlParams.get("c");

            let requestBody = null;
            if (quickCode) {
                requestBody = { quick_code: quickCode };
            } else if (authUser && authPass) {
                requestBody = { username: authUser, password: authPass };
            }

            if (requestBody) {
                try {
                    const result = await postLogin(requestBody);
                    if (result.success && result.user && snowflake(result.user.user_id)) {
                        currentUser = { ...result.user, user_id: snowflake(result.user.user_id), site_token: result.token || null };
                        needsFreshLogin = false;
                        try {
                            localStorage.setItem("kreit_auth_user", JSON.stringify(currentUser));
                        } catch (e) {}

                        window.history.replaceState({}, document.title, window.location.pathname);
                        renderAuthHeroBanner();
                        renderActiveView();
                        runTextScrambleAnimation(1000);
                        return true;
                    }
                } catch (e) {
                    console.warn("[AUTO_LOGIN]", e);
                }
            }
            return false;
        }

        // Start initial sync & continuous loop every 3 seconds
        fetchSyncData().then(async () => {
            // Check for direct login from Discord button or OAuth
            await checkUrlAutoLogin();
            await checkDiscordOAuthCallback();
        });
        setInterval(fetchSyncData, 3000);
    });
})();
