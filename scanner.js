/* NutriControl · scanner.js
 * Escáner de alimentos con tu modelo de Teachable Machine.
 *
 * Uso:
 *   NutriScanner.open({
 *     modelURL: "model/",          // carpeta con model.json, metadata.json y weights.bin
 *     onColor:  (color) => {},     // "verde" | "amarillo" | "rojo"  -> mándalo a tu prototipo físico
 *     onDetect: (item)  => {},     // se llama al tocar "Usar este alimento"
 *   });
 */
(function (global) {
  "use strict";

  var TF_URL = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@1.3.1/dist/tf.min.js";
  var TM_URL = "https://cdn.jsdelivr.net/npm/@teachablemachine/image@0.8/dist/teachablemachine-image.min.js";

  /* Las claves deben ser IGUALES a las etiquetas de tu modelo (metadata.json).
   * "nada" no se pone aquí: se ignora a propósito.
   * kcal100 y porcion son valores aproximados: cámbialos por los de tu base de datos. */
  var ALIMENTOS = {
    manzana: { nombre: "Manzana", buscar: "manzana", color: "verde",    kcal100: 52,  porcion: 150 },
    pan:     { nombre: "Pan",     buscar: "pan",     color: "amarillo", kcal100: 265, porcion: 50 },
    alfajor: { nombre: "Alfajor", buscar: "alfajor", color: "rojo",     kcal100: 430, porcion: 40 }
  };

  var COLORES = { verde: "#3aa655", amarillo: "#e8b923", rojo: "#d64545" };
  var TEXTO_COLOR = { verde: "Saludable", amarillo: "Moderado", rojo: "No saludable" };

  var modeloPromise = null;
  var activo = false;

  function cargarScript(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = function () { fail(new Error("No se pudo cargar " + src)); };
      document.head.appendChild(s);
    });
  }

  function cargarModelo(base) {
    if (!modeloPromise) {
      modeloPromise = cargarScript(TF_URL)
        .then(function () { return cargarScript(TM_URL); })
        .then(function () { return global.tmImage.load(base + "model.json", base + "metadata.json"); })
        .catch(function (e) { modeloPromise = null; throw e; });
    }
    return modeloPromise;
  }

  function inyectarEstilos() {
    if (document.getElementById("ns-estilos")) return;
    var css = [
      ".ns-fondo{position:fixed;inset:0;z-index:9999;background:#12261a;color:#fff;display:flex;flex-direction:column;font-family:system-ui,-apple-system,sans-serif}",
      ".ns-video{flex:1;min-height:0;width:100%;object-fit:cover;background:#000}",
      ".ns-panel{padding:16px 16px calc(16px + env(safe-area-inset-bottom,0px));background:#1f3d2b;display:flex;flex-direction:column;gap:12px}",
      ".ns-fila{display:flex;align-items:center;gap:14px}",
      ".ns-luces{display:flex;gap:8px}",
      ".ns-luz{width:28px;height:28px;border-radius:50%;background:#35503f;transition:background .2s,box-shadow .2s}",
      ".ns-estado{font-size:17px;line-height:1.3;flex:1}",
      ".ns-estado small{display:block;opacity:.75;font-size:13px;margin-top:2px}",
      ".ns-botones{display:flex;gap:10px}",
      ".ns-btn{flex:1;margin:0;padding:14px;border-radius:12px;border:0;font-size:16px;font-weight:600;cursor:pointer}",
      ".ns-usar{background:#fff;color:#1f3d2b}",
      ".ns-usar:disabled{opacity:.35;cursor:default}",
      ".ns-cerrar{background:transparent;color:#fff;border:1px solid #6b8a76}",
      ".ns-btn:focus-visible{outline:3px solid #e8b923;outline-offset:2px}"
    ].join("");
    var st = document.createElement("style");
    st.id = "ns-estilos";
    st.textContent = css;
    document.head.appendChild(st);
  }

  function crearUI() {
    var raiz = document.createElement("div");
    raiz.className = "ns-fondo";
    raiz.setAttribute("role", "dialog");
    raiz.setAttribute("aria-label", "Escáner de alimentos");
    raiz.innerHTML =
      '<video class="ns-video" playsinline muted autoplay></video>' +
      '<div class="ns-panel">' +
        '<div class="ns-fila">' +
          '<div class="ns-luces">' +
            '<div class="ns-luz" data-c="rojo"></div>' +
            '<div class="ns-luz" data-c="amarillo"></div>' +
            '<div class="ns-luz" data-c="verde"></div>' +
          '</div>' +
          '<div class="ns-estado" aria-live="polite">Cargando modelo…</div>' +
        '</div>' +
        '<div class="ns-botones">' +
          '<button class="ns-btn ns-cerrar" type="button">Cerrar</button>' +
          '<button class="ns-btn ns-usar" type="button" disabled>Usar este alimento</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(raiz);
    return {
      raiz: raiz,
      video: raiz.querySelector(".ns-video"),
      estado: raiz.querySelector(".ns-estado"),
      luces: raiz.querySelectorAll(".ns-luz"),
      usar: raiz.querySelector(".ns-usar"),
      cerrar: raiz.querySelector(".ns-cerrar")
    };
  }

  function pintarLuces(ui, color) {
    for (var i = 0; i < ui.luces.length; i++) {
      var l = ui.luces[i];
      var on = l.getAttribute("data-c") === color;
      l.style.background = on ? COLORES[color] : "#35503f";
      l.style.boxShadow = on ? "0 0 14px " + COLORES[color] : "none";
    }
  }

  function mensaje(ui, titulo, detalle) {
    ui.estado.innerHTML = "";
    ui.estado.appendChild(document.createTextNode(titulo));
    if (detalle) {
      var s = document.createElement("small");
      s.textContent = detalle;
      ui.estado.appendChild(s);
    }
  }

  async function open(opciones) {
    if (activo) return;
    activo = true;

    var cfg = Object.assign({
      modelURL: "model/",
      minConf: 0.85,        // confianza mínima (0 a 1)
      framesEstables: 5,    // lecturas seguidas iguales antes de confirmar (~1 s)
      intervaloMs: 200,     // cada cuánto se analiza la cámara
      autoColor: true,      // llama a onColor apenas se confirma un alimento
      alimentos: ALIMENTOS,
      onColor: function () {},
      onDetect: function () {}
    }, opciones || {});
    if (cfg.modelURL.slice(-1) !== "/") cfg.modelURL += "/";

    inyectarEstilos();
    var ui = crearUI();
    var stream = null;
    var timer = null;
    var detectado = null;
    var ultimoColorEnviado = null;
    var ultimo = null;
    var racha = 0;

    function cerrar() {
      activo = false;
      clearTimeout(timer);
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      ui.raiz.remove();
    }
    ui.cerrar.addEventListener("click", cerrar);
    ui.usar.addEventListener("click", function () {
      var item = detectado;
      cerrar();
      if (item) cfg.onDetect(item);
    });

    try {
      var modelo = await cargarModelo(cfg.modelURL);
      if (!activo) return;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("sin-camara");
      }
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      if (!activo) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      ui.video.srcObject = stream;
      await ui.video.play();
    } catch (e) {
      var msg = "No se pudo iniciar el escáner.";
      var det = "Revisa tu conexión y vuelve a intentar.";
      if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) {
        msg = "Falta permiso de cámara.";
        det = "Actívalo en los ajustes del navegador para este sitio.";
      } else if (e && (e.name === "NotFoundError" || e.message === "sin-camara")) {
        msg = "No se encontró una cámara.";
        det = "Usa un dispositivo con cámara y abre la página con https.";
      } else if (e && /model|404|fetch/i.test(String(e.message))) {
        msg = "No se encontró el modelo.";
        det = "Revisa que la carpeta " + cfg.modelURL + " tenga los 3 archivos.";
      }
      mensaje(ui, msg, det);
      console.error("[NutriScanner]", e);
      return;
    }

    mensaje(ui, "Apunta la cámara a un alimento");

    async function ciclo() {
      if (!activo) return;
      try {
        if (ui.video.readyState >= 2) {
          var preds = await modelo.predict(ui.video);
          var top = preds.reduce(function (a, b) { return b.probability > a.probability ? b : a; });
          procesar(top);
        }
      } catch (e) {
        console.error("[NutriScanner] predict", e);
      }
      if (activo) timer = setTimeout(ciclo, cfg.intervaloMs);
    }

    function procesar(top) {
      var info = cfg.alimentos[top.className];
      if (!info || top.probability < cfg.minConf) {
        ultimo = null;
        racha = 0;
        detectado = null;
        ui.usar.disabled = true;
        pintarLuces(ui, null);
        mensaje(ui, "Apunta la cámara a un alimento");
        return;
      }
      if (top.className === ultimo) racha++; else { ultimo = top.className; racha = 1; }
      var pct = Math.round(top.probability * 100);

      if (racha < cfg.framesEstables) {
        mensaje(ui, "Reconociendo " + info.nombre.toLowerCase() + "…", pct + "% de seguridad");
        return;
      }

      detectado = {
        label: top.className,
        nombre: info.nombre,
        buscar: info.buscar,
        color: info.color,
        kcal100: info.kcal100,
        porcion: info.porcion,
        confianza: top.probability
      };
      ui.usar.disabled = false;
      pintarLuces(ui, info.color);
      mensaje(ui, info.nombre + " · " + TEXTO_COLOR[info.color],
        pct + "% de seguridad · " + info.kcal100 + " kcal por 100 g");
      if (cfg.autoColor && info.color !== ultimoColorEnviado) {
        ultimoColorEnviado = info.color;
        try { cfg.onColor(info.color); } catch (e) { console.error("[NutriScanner] onColor", e); }
      }
    }

    ciclo();
  }

  global.NutriScanner = { open: open, ALIMENTOS: ALIMENTOS };
})(window);
