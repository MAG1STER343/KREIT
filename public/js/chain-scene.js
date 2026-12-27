/* Original KREIT chrome link scene. No models, textures, libraries or network requests.
   Real elliptical torus meshes, alternating planes, depth-buffered 3D and procedural
   reflections. A still SVG remains visible if WebGL isn't available. */
(function () {
    "use strict";
    const canvas = document.getElementById("chain-canvas");
    const stage = canvas && canvas.closest(".chain-stage");
    if (!canvas || !stage) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let gl;
    try {
        gl = canvas.getContext("webgl", {
            alpha: true, antialias: true, depth: true,
            premultipliedAlpha: false, powerPreference: "low-power",
            preserveDrawingBuffer: false
        });
    } catch (error) { return; }
    if (!gl) return;
    // Software renderers should not compete with the UI thread on older PCs/headless Chrome.
    const debugRenderer = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererName = debugRenderer ? String(gl.getParameter(debugRenderer.UNMASKED_RENDERER_WEBGL) || "") : "";
    const softwareRenderer = /swiftshader|llvmpipe|software|mesa offscreen/i.test(rendererName);
    const shouldAnimate = () => !motion.matches && !softwareRenderer;

    const vs = [
        "attribute vec3 a_position;",
        "attribute vec3 a_normal;",
        "uniform mat4 u_model;",
        "uniform mat4 u_projection;",
        "varying vec3 v_world;",
        "varying vec3 v_normal;",
        "void main() {",
        "  vec4 p = u_model * vec4(a_position, 1.0);",
        "  v_world = p.xyz;",
        "  v_normal = mat3(u_model) * a_normal;",
        "  gl_Position = u_projection * p;",
        "}"
    ].join("\n");
    const fs = [
        "precision mediump float;",
        "varying vec3 v_world;",
        "varying vec3 v_normal;",
        "uniform float u_phase;",
        "float strip(vec3 r, vec3 axis, float center, float width) {",
        "  return 1.0-smoothstep(width*0.20, width, abs(dot(r,axis)-center));",
        "}",
        "void main() {",
        " vec3 n = normalize(v_normal);",
        " vec3 v = normalize(vec3(0.0,0.0,12.5)-v_world);",
        " vec3 r = reflect(-v,n);",
        " float sky = smoothstep(-0.68,0.94,r.y);",
        " vec3 env = mix(vec3(0.018,0.031,0.055),vec3(0.34,0.48,0.66),sky);",
        " float topbox = strip(r,normalize(vec3(0.16,0.88,0.44)),0.80,0.26);",
        " topbox *= (0.55 + 0.45*smoothstep(-0.90,0.30,r.x));",
        " float bar = strip(r,normalize(vec3(0.94,0.10,0.33)),0.45,0.13);",
        " float rim = strip(r,normalize(vec3(-0.72,0.65,0.21)),0.53,0.32);",
        " float floorbox = strip(r,normalize(vec3(0.10,-0.96,0.26)),0.68,0.16);",
        " env += vec3(1.05,1.23,1.46)*topbox + vec3(0.62,0.85,1.15)*bar;",
        " env += vec3(0.33,0.62,1.0)*rim + vec3(0.48,0.51,0.56)*floorbox;",
        " float facing = max(0.0, dot(n,v));",
        " float fresnel = pow(1.0-facing, 4.0);",
        " float fill = max(0.0,dot(n, normalize(vec3(-0.5,0.8,0.9))));",
        " float key = pow(max(0.0,dot(n,normalize(vec3(0.0,0.77,0.65)))),12.0);",
        " vec3 chrome = env*(0.88 + 0.12*fill) + vec3(0.10,0.15,0.23)*fresnel + vec3(0.18,0.22,0.29)*key;",
        " chrome *= 0.87 + 0.13*cos(v_world.x*0.17 + u_phase);",
        " chrome = vec3(1.0)-exp(-chrome*1.20);",
        " chrome = pow(chrome,vec3(0.74));",
        " gl_FragColor = vec4(chrome,1.0);",
        "}"
    ].join("\n");
    function shader(kind, source) {
        const object = gl.createShader(kind);
        gl.shaderSource(object, source);
        gl.compileShader(object);
        if (!gl.getShaderParameter(object, gl.COMPILE_STATUS)) {
            gl.deleteShader(object);
            throw new Error("KREIT scene shader unavailable");
        }
        return object;
    }
    let program;
    let vertexBuffer;
    let indexBuffer;
    let indexCount;
    let projectionLocation, modelLocation, phaseLocation;
    try {
        const vertex = shader(gl.VERTEX_SHADER, vs);
        const fragment = shader(gl.FRAGMENT_SHADER, fs);
        program = gl.createProgram();
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        gl.deleteShader(vertex); gl.deleteShader(fragment);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("KREIT scene link failed");
        gl.useProgram(program);

        /* Elliptical chain-link centerline with true circular tube cross sections.
           Each even/odd mesh is turned roughly 90 degrees around its long axis. */
        const segments = 88, tubeSegments = 20;
        const majorX = 0.96, majorY = 0.52, tube = 0.174;
        const vertices = [], indices = [];
        for (let i = 0; i <= segments; i++) {
            const u = i * Math.PI * 2 / segments;
            const c = Math.cos(u), s = Math.sin(u);
            let nx = c / majorX, ny = s / majorY;
            const nn = Math.hypot(nx, ny);
            nx /= nn; ny /= nn;
            for (let j = 0; j <= tubeSegments; j++) {
                const angle = j * Math.PI * 2 / tubeSegments;
                const cv = Math.cos(angle), sv = Math.sin(angle);
                const x = nx * cv, y = ny * cv, z = sv;
                vertices.push(majorX*c+tube*x, majorY*s+tube*y, tube*z, x,y,z);
            }
        }
        for (let i = 0; i < segments; i++) {
            for (let j = 0; j < tubeSegments; j++) {
                const a = i*(tubeSegments+1)+j, b = a+tubeSegments+1;
                indices.push(a,b,a+1, a+1,b,b+1);
            }
        }
        vertexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
        indexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
        indexCount = indices.length;
        const position = gl.getAttribLocation(program, "a_position");
        const normal = gl.getAttribLocation(program, "a_normal");
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(normal);
        gl.vertexAttribPointer(normal, 3, gl.FLOAT, false, 24, 12);
        projectionLocation = gl.getUniformLocation(program, "u_projection");
        modelLocation = gl.getUniformLocation(program, "u_model");
        phaseLocation = gl.getUniformLocation(program, "u_phase");
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.clearColor(0,0,0,0);
    } catch (error) { return; }

    // Orthographic world coordinates, with depth determining actual link occlusion.
    // The light and link plane rotate gently to give real reflective volume.
    let width = 1, height = 1, frameId = 0, active = true, visible = true, lastFrame = 0;
    let started = performance.now(), pausedAt = 0;
    const links = 7, spacing = 1.48;
    function projection(aspect) {
        const worldWidth = 11.9, worldHeight = Math.max(5.2,worldWidth/aspect);
        const w = worldHeight * aspect;
        return new Float32Array([
            2/w,0,0,0, 0,2/worldHeight,0,0, 0,0,-0.1,0, 0,0,0,1
        ]);
    }
    function model(x,y,z,theta,roll,scale) {
        const c=Math.cos(theta),s=Math.sin(theta),cr=Math.cos(roll),sr=Math.sin(roll);
        return new Float32Array([
            scale*c,scale*s,0,0,
            -scale*s*cr,scale*c*cr,scale*sr,0,
            scale*s*sr,-scale*c*sr,scale*cr,0,
            x,y,z,1
        ]);
    }
    function draw(ms) {
        if (!active || width <= 1 || height <= 1) return;
        const t = !shouldAnimate() ? 0 : (ms-started)/1000;
        const sway = Math.sin(t*.28)*.13;
        const slow = Math.sin(t*.21)*.035;
        gl.viewport(0,0,width,height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniformMatrix4fv(projectionLocation,false,projection(width/height));
        gl.uniform1f(phaseLocation,t*.18);
        for (let i=0; i<links; i++) {
            const n=i-(links-1)/2;
            const x=n*spacing;
            const y=0.20 - x*.37 + .034*x*x + sway;
            const z=.19*Math.sin(n*.8+t*.24);
            const theta=Math.atan(-.37+.068*x)+slow;
            const roll=.22 + (i%2)*Math.PI*.5 + .18*Math.sin(t*.34+n*.54);
            gl.uniformMatrix4fv(modelLocation,false,model(x,y,z,theta,roll,1.08));
            gl.drawElements(gl.TRIANGLES,indexCount,gl.UNSIGNED_SHORT,0);
        }
        stage.classList.add("webgl-ready");
        stage.dataset.motion = shouldAnimate() ? "animated" : "still";
    }
    function stop() {
        if (frameId) cancelAnimationFrame(frameId);
        frameId=0;
    }
    function tick(ms) {
        frameId=0;
        if (!active || !visible || document.hidden || !shouldAnimate()) return;
        // Cap to 30fps and 1.5 device-pixel ratio, so the chrome is decorative, not a load.
        if (ms-lastFrame >= 32) { draw(ms); lastFrame=ms; }
        frameId=requestAnimationFrame(tick);
    }
    function refresh() {
        stop();
        if (!active || !visible || document.hidden) return;
        draw(performance.now());
        if (shouldAnimate()) frameId=requestAnimationFrame(tick);
    }
    function resize() {
        const rect=stage.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) { stop(); return; }
        const ratio=Math.min(window.devicePixelRatio || 1,1.5);
        const nextW=Math.round(rect.width*ratio), nextH=Math.round(rect.height*ratio);
        if (nextW!==width || nextH!==height) {
            width=nextW; height=nextH; canvas.width=width; canvas.height=height;
        }
        refresh();
    }
    if ("ResizeObserver" in window) {
        new ResizeObserver(resize).observe(stage);
    } else { window.addEventListener("resize", resize, {passive:true}); }
    if ("IntersectionObserver" in window) {
        new IntersectionObserver(entries=>{
            visible=entries[0].isIntersecting;
            if (visible) resize(); else stop();
        }, {rootMargin:"60px"}).observe(stage);
    }
    document.addEventListener("visibilitychange", refresh);
    if (motion.addEventListener) motion.addEventListener("change",refresh);
    else if (motion.addListener) motion.addListener(refresh);
    canvas.addEventListener("webglcontextlost", event=>{
        event.preventDefault(); active=false; stop(); stage.classList.remove("webgl-ready");
    });
    // Avoid animated work or a blank stage under reduced motion.
    resize();
})();
