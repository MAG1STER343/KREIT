/**
 * KREIT · GENY NETWORK — MONO 3D Engine
 * Черно-белая 3D-сцена: перспективная сетка-пол, объёмное поле частиц
 * и летящие "потоки данных". Всё рисуется в оттенках серого на чистом чёрном.
 */

(function () {
    const canvas = document.createElement("canvas");
    canvas.id = "ambient-canvas";
    document.body.prepend(canvas);

    const ctx = canvas.getContext("2d");
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);
    const DPR = Math.min(2, window.devicePixelRatio || 1);

    function resize() {
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = width * DPR;
        canvas.height = height * DPR;
        canvas.style.width = width + "px";
        canvas.style.height = height + "px";
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
    resize();
    window.addEventListener("resize", resize);

    // Камера и мышь (мягкий параллакс поворачивает сцену)
    const camera = { rx: -0.32, ry: 0, targetRx: -0.32, targetRy: 0, fov: 420 };
    const mouse = { x: 0, y: 0 };

    window.addEventListener("mousemove", (e) => {
        mouse.x = (e.clientX / width) * 2 - 1;
        mouse.y = (e.clientY / height) * 2 - 1;
    });

    // ============ 3D ПЕРСПЕКТИВНАЯ ПРОЕКЦИЯ ============
    function project(x, y, z) {
        // Вращение вокруг осей X и Y (параллакс от мыши)
        const cosY = Math.cos(camera.ry);
        const sinY = Math.sin(camera.ry);
        let x1 = x * cosY - z * sinY;
        let z1 = x * sinY + z * cosY;

        const cosX = Math.cos(camera.rx);
        let y1 = y * cosX - z1 * Math.sin(camera.rx);
        let z2 = y * Math.sin(camera.rx) + z1 * cosX;

        const depth = z2 + 900; // расстояние до камеры
        if (depth < 40) return null; // за камерой
        const scale = camera.fov / depth;
        return {
            x: width / 2 + x1 * scale,
            y: height / 2 + y1 * scale + height * 0.28,
            scale: scale,
            depth: depth
        };
    }

    // ============ БЕСКОНЕЧНАЯ СЕТКА-ПОЛ ============
    const GRID = {
        spacing: 110,      // расстояние между линиями
        lines: 26,         // количество линий вперёд
        sideLines: 18,     // линий в стороны
        speed: 0.55        // скорость движения к камере
    };
    let gridOffset = 0;

    function drawGrid(time) {
        const half = ((GRID.sideLines - 1) / 2) * GRID.spacing;
        gridOffset = (gridOffset + GRID.speed) % GRID.spacing;

        // Линии, уходящие в перспективу (вдоль оси Z)
        for (let i = -half; i <= half; i += GRID.spacing) {
            ctx.beginPath();
            let started = false;
            for (let j = 0; j <= GRID.lines; j++) {
                const z = j * GRID.spacing - gridOffset;
                const p = project(i, 300, z - 200);
                if (p) {
                    const alpha = Math.max(0, 0.22 * (1 - j / GRID.lines));
                    if (!started) { ctx.moveTo(p.x, p.y); started = true; }
                    else ctx.lineTo(p.x, p.y);
                    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
                }
            }
            if (started) {
                ctx.lineWidth = 1;
                ctx.stroke();
            }
        }

        // Поперечные линии (движутся к зрителю)
        for (let j = 0; j <= GRID.lines; j++) {
            const z = j * GRID.spacing - gridOffset - 200;
            ctx.beginPath();
            let started = false;
            let firstP = null;
            for (let i = -half; i <= half; i += GRID.spacing) {
                const p = project(i, 300, z);
                if (p) {
                    if (!started) { ctx.moveTo(p.x, p.y); started = true; firstP = p; }
                    else ctx.lineTo(p.x, p.y);
                }
            }
            if (started && firstP) {
                const alpha = Math.max(0, 0.16 * (1 - (z + 200) / (GRID.lines * GRID.spacing)));
                ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
                ctx.lineWidth = 1;
                ctx.stroke();
            }
        }

        // Горизонт: тонкая светящаяся белая линия
        const hz1 = project(-half, 300, GRID.lines * GRID.spacing - 200);
        const hz2 = project(half, 300, GRID.lines * GRID.spacing - 200);
        if (hz1 && hz2) {
            const grad = ctx.createLinearGradient(hz1.x, hz1.y, hz2.x, hz2.y);
            grad.addColorStop(0, "rgba(255,255,255,0)");
            grad.addColorStop(0.5, "rgba(255,255,255,0.55)");
            grad.addColorStop(1, "rgba(255,255,255,0)");
            ctx.strokeStyle = grad;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(hz1.x, hz1.y);
            ctx.lineTo(hz2.x, hz2.y);
            ctx.stroke();
        }
    }

    // ============ ОБЪЁМНОЕ ПОЛЕ ЧАСТИЦ ============
    let particles = [];
    function initParticles() {
        particles = [];
        const count = Math.min(160, Math.floor((width * height) / 9000));
        for (let i = 0; i < count; i++) {
            particles.push({
                x: (Math.random() - 0.5) * 2400,
                y: (Math.random() - 0.5) * 1500,
                z: Math.random() * 2600,
                size: Math.random() * 2.2 + 0.7,
                baseAlpha: Math.random() * 0.6 + 0.25,
                speed: Math.random() * 3 + 1.2,
                drift: (Math.random() - 0.5) * 0.6,
                pulse: Math.random() * Math.PI * 2,
                pulseSpeed: Math.random() * 2 + 1
            });
        }
    }
    initParticles();
    window.addEventListener("resize", initParticles);

    function drawParticles(time) {
        for (const p of particles) {
            p.z -= p.speed;
            p.x += p.drift;
            if (p.z < 20) { // перезапуск в глубину
                p.z = 2600;
                p.x = (Math.random() - 0.5) * 2400;
                p.y = (Math.random() - 0.5) * 1500;
            }
            const pr = project(p.x, p.y, p.z);
            if (!pr) continue;

            const twinkle = 0.7 + 0.3 * Math.sin(time * p.pulseSpeed + p.pulse);
            const alpha = Math.min(1, p.baseAlpha * twinkle * pr.scale * 2.2);
            const r = Math.max(0.4, p.size * pr.scale);

            ctx.beginPath();
            ctx.arc(pr.x, pr.y, r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255,255,255,${alpha})`;
            ctx.fill();

            // мягкое свечение для крупных ближних частиц
            if (pr.scale > 0.5 && r > 1.6) {
                const glow = ctx.createRadialGradient(pr.x, pr.y, 0, pr.x, pr.y, r * 5);
                glow.addColorStop(0, `rgba(255,255,255,${alpha * 0.35})`);
                glow.addColorStop(1, "rgba(255,255,255,0)");
                ctx.fillStyle = glow;
                ctx.beginPath();
                ctx.arc(pr.x, pr.y, r * 5, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    // ============ ПОТОКИ ДАННЫХ (вертикальные белые трассы) ============
    const streams = [];
    function initStreams() {
        streams.length = 0;
        const count = Math.min(14, Math.floor(width / 110));
        for (let i = 0; i < count; i++) {
            streams.push({
                x: (Math.random() - 0.5) * 2200,
                y: 260 + Math.random() * 120,
                z: 300 + Math.random() * 1800,
                len: 90 + Math.random() * 160,
                speed: 6 + Math.random() * 9,
                alpha: Math.random() * 0.30 + 0.12
            });
        }
    }
    initStreams();
    window.addEventListener("resize", initStreams);

    function drawStreams() {
        for (const s of streams) {
            s.y -= s.speed;
            if (s.y < -500) {
                s.y = 300;
                s.x = (Math.random() - 0.5) * 2200;
                s.z = 300 + Math.random() * 1800;
            }
            const p1 = project(s.x, s.y, s.z);
            const p2 = project(s.x, s.y + s.len, s.z);
            if (!p1 || !p2) continue;
            const grad = ctx.createLinearGradient(p1.x, p1.y, p2.x, p2.y);
            grad.addColorStop(0, `rgba(255,255,255,${s.alpha * p1.scale})`);
            grad.addColorStop(1, "rgba(255,255,255,0)");
            ctx.strokeStyle = grad;
            ctx.lineWidth = Math.max(0.5, 1.4 * p1.scale);
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.stroke();
        }
    }

    // ============ СВЕТ У КУРСОРА (монохромный прожектор) ============
    function drawMouseGlow() {
        const mx = width / 2 + mouse.x * width * 0.18;
        const my = height / 2 + mouse.y * height * 0.12;
        const glow = ctx.createRadialGradient(mx, my, 0, mx, my, 420);
        glow.addColorStop(0, "rgba(255,255,255,0.05)");
        glow.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, width, height);
    }

    function drawVignette() {
        const v = ctx.createRadialGradient(
            width / 2, height / 2, Math.min(width, height) * 0.4,
            width / 2, height / 2, Math.max(width, height) * 0.8
        );
        v.addColorStop(0, "rgba(0,0,0,0)");
        v.addColorStop(1, "rgba(0,0,0,0.7)");
        ctx.fillStyle = v;
        ctx.fillRect(0, 0, width, height);
    }

    // ============ ГЛАВНЫЙ ЦИКЛ ============
    function animate() {
        const time = Date.now() * 0.001;

        // Плавный поворот сцены за мышью
        camera.targetRy = mouse.x * 0.10;
        camera.targetRx = -0.32 - mouse.y * 0.05;
        camera.ry += (camera.targetRy - camera.ry) * 0.04;
        camera.rx += (camera.targetRx - camera.rx) * 0.04;

        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, width, height);

        drawMouseGlow();
        drawGrid(time);
        drawStreams();
        drawParticles(time);
        drawVignette();

        requestAnimationFrame(animate);
    }
    animate();
})();
