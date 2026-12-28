import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = 'https://mvsepnwkkcibzskuapsz.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12c2Vwbndra2NpYnpza3VhcHN6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA5MDc0MTAsImV4cCI6MjEwNjQ4MzQxMH0.pDg6hJTFl7MnuadztS_cmZLgKk9rydvmlHtEfhT25H0'

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)

let usuarioActual = null;
let periodo = { preset: 'mes', offset: 0, desde: null, hasta: null };
let filtroBusquedaMovimientos = '';
const filtroMov = { periodo: 'panel', persona: '', categoria: '', tipo: '' };
let limiteMov = 50;
let datosCargados = false;
let cacheDatos = { 
  gastos: [], ingresos: [], configuracion: [], metas: [], tarjetas: [],
  bcp: {tabla:'bcp_credito', data:[]}, 
  bbva_credito: {tabla:'bbva_credito', data:[]}
};

// Formateadores rápidos
const S = n => 'S/ ' + (Number(n) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const iso = d => d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
const dm = d => ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2);

window.setFechaHoy = function(id) {
  const d = new Date();
  const el = document.getElementById(id);
  if (el) el.value = iso(d);
};

function toast(msg, ok = true) {
  const t = document.getElementById('toast');
  if(!t) { alert(msg); return; } 
  t.className = `fixed bottom-20 lg:bottom-8 left-1/2 -translate-x-1/2 z-50 w-11/12 max-w-sm rounded-2xl px-4 py-3 text-xs font-bold text-center shadow-2xl transition-all duration-300 ${ok ? 'bg-slate-900 text-white' : 'bg-rose-600 text-white'}`;
  t.innerText = msg;
  t.classList.remove('hidden');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.add('hidden'), 3500);
}

function normalizar(obj) {
  const nuevo = {};
  for (let key in obj) {
    if (!key) continue;
    const cleanKey = String(key).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    nuevo[cleanKey] = obj[key];
  }
  nuevo.id = obj.id || obj.ID || obj.Id;
  return nuevo;
}

async function safeQuerySupabase(queryFn) {
  try {
    const { data, error } = await queryFn();
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (e) {
    return { data: [], error: e };
  }
}

/* Lee una tabla completa por páginas (Supabase limita las filas por consulta) */
async function fetchTodo(tabla) {
  const filas = [];
  while (true) {
    const { data, error } = await supabase.from(tabla)
      .select('*')
      .order('id', { ascending: false })
      .range(filas.length, filas.length + 999);
    if (error) return { data: null, error };
    if (!data || data.length === 0) return { data: filas, error: null };
    filas.push(...data);
  }
}

/* CÁLCULO CENTRALIZADO DE TARJETAS DE CRÉDITO */
function calcularEstadoTarjetas() {
  return (cacheDatos.tarjetas || [])
    .filter(t => t.activa !== false)
    .map(t => {
      const linea = Number(t.linea_total) || 0;
      const consumoInicial = Number(t.consumo_inicial) || 0;
      let comprasTc = 0;
      let pagosTc = 0;
      const movimientosTarjeta = [];

      cacheDatos.gastos.forEach(g => {
        if (String(g.tarjeta_id) === String(t.id)) {
          const metodo = String(g.metodo_pago || '').toLowerCase();
          const m = Number(g.monto) || 0;
          if (metodo === 'tarjeta de crédito') {
            comprasTc += m;
            movimientosTarjeta.push({ ...g, tipo_tc: 'compra' });
          } else if (metodo === 'pago tarjeta') {
            pagosTc += m;
            movimientosTarjeta.push({ ...g, tipo_tc: 'pago' });
          }
        }
      });

      movimientosTarjeta.sort((a, b) => {
        const fA = a.fecha || '';
        const fB = b.fecha || '';
        if (fA === fB) return b.id - a.id;
        return fB > fA ? 1 : -1;
      });

      const consumido = Math.max(0, consumoInicial + comprasTc - pagosTc);
      const disponible = linea - consumido;
      const porcUso = linea > 0 ? Math.min(100, Math.round((consumido / linea) * 100)) : 0;

      return {
        ...t,
        linea,
        consumoInicial,
        comprasTc,
        pagosTc,
        consumido,
        disponible,
        porcUso,
        movimientosTarjeta
      };
    });
}

/* SISTEMA DE AUTH PROFESIONAL Y SEGURO */
async function verificarAutenticacion() {
  let layer = document.getElementById('viewLogin');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'viewLogin';
    layer.className = 'fixed inset-0 z-50 bg-slate-950 flex items-center justify-center p-4 transition-opacity duration-300';
    document.body.appendChild(layer);
  }

  layer.innerHTML = `
    <div class="bg-slate-900 border border-slate-800 rounded-3xl p-8 max-w-md w-full shadow-2xl text-center relative overflow-hidden animate-fade-in">
      <div class="absolute -top-24 -right-24 w-48 h-48 bg-sky-500/10 rounded-full blur-3xl pointer-events-none"></div>
      <div class="absolute -bottom-24 -left-24 w-48 h-48 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>

      <div class="w-16 h-16 bg-gradient-to-tr from-sky-500 to-indigo-600 text-white rounded-2xl flex items-center justify-center mx-auto mb-4 text-2xl shadow-xl shadow-sky-500/20">
        <i class="fa-solid fa-wallet"></i>
      </div>
      <h2 class="text-xl font-black text-white tracking-tight mb-1">Control Financiero</h2>
      <p class="text-xs text-slate-400 mb-6 font-medium">Verificando sesión activa...</p>
      
      <div class="w-8 h-8 border-2 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto"></div>
    </div>`;
  layer.classList.remove('hidden');

  const { data: { session }, error } = await supabase.auth.getSession();

  if (error || !session) {
    usuarioActual = null;
    layer.innerHTML = `
      <div class="bg-slate-900 border border-slate-800/80 rounded-3xl p-8 max-w-md w-full shadow-2xl text-center relative overflow-hidden animate-fade-in">
        <div class="absolute -top-24 -right-24 w-48 h-48 bg-sky-500/10 rounded-full blur-3xl pointer-events-none"></div>
        <div class="absolute -bottom-24 -left-24 w-48 h-48 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>

        <div class="w-16 h-16 bg-gradient-to-tr from-sky-500 to-indigo-600 text-white rounded-2xl flex items-center justify-center mx-auto mb-4 text-2xl shadow-xl shadow-sky-500/20">
          <i class="fa-solid fa-vault"></i>
        </div>
        <h2 class="text-xl font-black text-white tracking-tight mb-1">Acceso al Sistema</h2>
        <p class="text-xs text-slate-400 mb-6 font-medium">Ingresa tus credenciales para continuar</p>
        
        <form id="formLogin" onsubmit="window.ejecutarLogin(event)" class="space-y-4 text-left relative z-10">
          <div>
            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 ml-1">Correo Electrónico</label>
            <div class="relative">
              <span class="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-500 text-sm">
                <i class="fa-solid fa-envelope"></i>
              </span>
              <input type="email" id="loginEmail" required placeholder="tu@correo.com" class="w-full bg-slate-950/60 border border-slate-800 rounded-2xl pl-11 pr-4 py-3.5 text-sm font-semibold text-white placeholder-slate-600 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-all">
            </div>
          </div>
          <div>
            <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 ml-1">Contraseña</label>
            <div class="relative">
              <span class="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-500 text-sm">
                <i class="fa-solid fa-lock"></i>
              </span>
              <input type="password" id="loginClave" required placeholder="••••••••" class="w-full bg-slate-950/60 border border-slate-800 rounded-2xl pl-11 pr-4 py-3.5 text-sm font-semibold text-white placeholder-slate-600 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-all">
            </div>
          </div>
          <button type="submit" id="btnIngresarApp" class="w-full bg-gradient-to-r from-sky-500 to-indigo-600 active:scale-95 text-white font-bold py-3.5 rounded-2xl text-sm shadow-lg shadow-sky-500/25 transition-all mt-2">
            Iniciar Sesión
          </button>
          <div class="text-center pt-2">
            <button type="button" onclick="window.recuperarContrasena()" class="text-xs text-sky-400 font-semibold hover:text-sky-300 transition-colors">
              ¿Olvidaste tu contraseña?
            </button>
          </div>
        </form>
      </div>`;
    layer.classList.remove('hidden');
  } else {
    const emailSesion = session.user.email.toLowerCase();
    if (emailSesion.includes('jhonathan') || emailSesion.includes('pernia')) {
        usuarioActual = 'Jhonathan';
    } else if (emailSesion.includes('sindy')) {
        usuarioActual = 'Sindy';
    } else {
        const parts = session.user.email.split('@')[0];
        usuarioActual = parts.charAt(0).toUpperCase() + parts.slice(1);
    }
    
    layer.classList.add('hidden');
    inicializarRealtime();
    cargarDashboard();
  }
}

window.ejecutarLogin = async function(e) {
  if(e) e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim();
  const cla = document.getElementById('loginClave').value;
  const btn = document.getElementById('btnIngresarApp');
  
  if(!email) { toast('Ingresa tu correo', false); return; }

  btn.innerText = 'Verificando...';
  btn.disabled = true;

  try {
    const { error } = await supabase.auth.signInWithPassword({
      email: email,
      password: cla
    });

    if (error) throw error;

    const emailLower = email.toLowerCase();
    if (emailLower.includes('jhonathan') || emailLower.includes('pernia')) {
        usuarioActual = 'Jhonathan';
    } else if (emailLower.includes('sindy')) {
        usuarioActual = 'Sindy';
    } else {
        const parts = email.split('@')[0];
        usuarioActual = parts.charAt(0).toUpperCase() + parts.slice(1);
    }

    toast(`¡Bienvenido, ${usuarioActual}!`, true);
    inicializarRealtime();
    verificarAutenticacion();
  } catch (err) {
    toast('Credenciales incorrectas o error de acceso', false);
    btn.innerText = 'Iniciar Sesión';
    btn.disabled = false;
  }
}

/* SUPABASE REALTIME */
function inicializarRealtime() {
  if (window._realtimeIniciado) return;
  window._realtimeIniciado = true;

  supabase.channel('public-db-changes')
    .on('postgres_changes', { event: '*', schema: 'public' }, () => {
      cargarDashboard(true);
    })
    .subscribe();
}

window.recuperarContrasena = function() {
  const emailInput = document.getElementById('loginEmail');
  const emailSugerido = emailInput ? emailInput.value.trim() : '';

  let modalRecu = document.getElementById('modalRecuperacion');
  if (!modalRecu) {
    modalRecu = document.createElement('div');
    modalRecu.id = 'modalRecuperacion';
    modalRecu.className = 'fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in';
    document.body.appendChild(modalRecu);
  }

  modalRecu.innerHTML = `
    <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-sm w-full shadow-2xl text-center">
      <div class="w-14 h-14 bg-sky-500/10 text-sky-400 rounded-2xl flex items-center justify-center mx-auto mb-3 text-2xl border border-sky-500/20">
        <i class="fa-solid fa-key"></i>
      </div>
      <h2 class="text-lg font-bold text-white mb-1">Recuperar Contraseña</h2>
      <p class="text-xs text-slate-400 mb-5">Ingresa tu correo electrónico registrado.</p>
      
      <form onsubmit="window.enviarRecuperacion(event)" class="space-y-3.5 text-left">
        <div>
          <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Correo Electrónico</label>
          <input type="email" id="emailRecuperacion" required value="${esc(emailSugerido)}" placeholder="tu@correo.com" class="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-sm font-semibold text-white outline-none focus:border-sky-500">
        </div>
        <div class="flex gap-2 mt-4">
          <button type="button" onclick="document.getElementById('modalRecuperacion').remove()" class="flex-1 bg-slate-800 active:scale-95 text-slate-300 font-bold py-3 rounded-2xl text-xs transition-all">Cancelar</button>
          <button type="submit" id="btnEnviarRecu" class="flex-1 bg-sky-500 active:scale-95 text-white font-bold py-3 rounded-2xl text-xs shadow-lg shadow-sky-500/30 transition-all">Enviar Enlace</button>
        </div>
      </form>
    </div>
  `;
  modalRecu.classList.remove('hidden');
};

window.enviarRecuperacion = async function(e) {
  if(e) e.preventDefault();
  const email = document.getElementById('emailRecuperacion').value.trim();
  const btn = document.getElementById('btnEnviarRecu');
  if(!email) { toast('Ingresa un correo válido', false); return; }

  btn.innerText = 'Enviando...';
  btn.disabled = true;

  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    if (error) throw error;
    toast("¡Te hemos enviado un correo con las instrucciones!", true);
    document.getElementById('modalRecuperacion').remove();
  } catch (err) {
    toast("Error al enviar el correo: " + err.message, false);
    btn.innerText = 'Enviar Enlace';
    btn.disabled = false;
  }
};

window.cerrarSesion = async function() {
  await supabase.auth.signOut();
  usuarioActual = null;
  verificarAutenticacion();
}

window.cambiarClaveWeb = async function(e) {
  if(e) e.preventDefault();
  const nuevaClave = document.getElementById('nuevaClaveWeb').value;
  if (!nuevaClave || nuevaClave.length < 6) {
    toast('La contraseña debe tener al menos 6 caracteres', false);
    return;
  }
  
  const btn = document.getElementById('btnCambiarClaveWeb');
  btn.innerText = 'Actualizando...';
  btn.disabled = true;

  try {
    const { error } = await supabase.auth.updateUser({ password: nuevaClave });
    if (error) throw error;
    toast('¡Contraseña actualizada con éxito!', true);
    document.getElementById('nuevaClaveWeb').value = '';
    btn.innerText = 'Actualizar Contraseña';
    btn.disabled = false;
  } catch (err) {
    toast('Error al actualizar contraseña: ' + err.message, false);
    btn.innerText = 'Actualizar Contraseña';
    btn.disabled = false;
  }
}

/* Menú "Más" del celular: se abre desde abajo */
window.abrirMenuMas = function() {
  const d = document.createElement('dialog');
  d.className = 'w-full max-w-none mb-0 mx-0 rounded-t-3xl p-4 pb-8 shadow-2xl backdrop:bg-slate-900/50';
  const opcion = (vista, icono, texto) => `<button type="button" data-ir="${vista}" class="w-full flex items-center gap-4 px-3 py-4 text-sm font-bold text-slate-700 border-b border-slate-100"><i class="fa-solid ${icono} w-6 text-center text-lg text-sky-500"></i>${texto}</button>`;
  d.innerHTML = opcion('analisis', 'fa-chart-column', 'Análisis') + opcion('metas', 'fa-bullseye', 'Metas de ahorro') + opcion('config', 'fa-sliders', 'Ajustes')
    + '<button type="button" data-cerrar class="w-full mt-3 py-3 rounded-xl bg-slate-100 text-sm font-bold text-slate-600">Cerrar</button>';
  d.onclick = e => {
    const boton = e.target.closest('button');
    if (boton?.dataset.ir) window.mostrarVista(boton.dataset.ir);
    if (boton || e.target === d) d.close();
  };
  d.onclose = () => d.remove();
  document.body.appendChild(d);
  d.showModal();
};

window.mostrarVista = function(vista) {
  const mapa = { dash: 'viewDash', registro: 'viewRegistro', creditos: 'viewDeudas', config: 'viewConfig', metas: 'viewMetas', pagos: 'viewPagos', analisis: 'viewAnalisis' };
  Object.keys(mapa).forEach(v => {
    const el = document.getElementById(mapa[v]);
    if(el) el.classList.toggle('hidden', v !== vista);
  });
  document.querySelectorAll('.nav-item').forEach(b => {
    const activo = b.dataset.vista === vista || (vista === 'creditos' && b.dataset.vista === 'deudas');
    b.classList.toggle('activo', activo);
  });
  document.getElementById('btnMas')?.classList.toggle('activo', vista === 'metas' || vista === 'config' || vista === 'analisis');
  const titulos = { dash: 'Panel General', registro: 'Nuevo Registro', creditos: 'Créditos y Tarjetas', config: 'Ajustes', metas: 'Metas de Ahorro', pagos: 'Por Pagar', analisis: 'Análisis' };
  const titMovil = document.getElementById('tituloVistaMovil');
  if(titMovil) titMovil.innerText = titulos[vista];
  
  if (vista === 'registro') {
    const hoy = new Date();
    const fG = document.getElementById('fechaGasto');
    const fI = document.getElementById('fechaIngreso');
    if (fG && (!fG.value || fG.value === '')) fG.value = iso(hoy);
    if (fI && (!fI.value || fI.value === '')) fI.value = iso(hoy);
    if (usuarioActual) {
      const rG = document.getElementById('responsableGasto');
      const rI = document.getElementById('responsableIngreso');
      if (rG) rG.value = usuarioActual;
      if (rI) rI.value = usuarioActual;
    }
    poblarSelectoresTarjetas();
  }
  
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (vista === 'creditos') cargarModuloCreditosDetallado();
}

document.querySelectorAll('.nav-item').forEach(b => {
  b.addEventListener('click', () => {
    const v = b.dataset.vista;
    window.mostrarVista(v === 'deudas' ? 'creditos' : v);
  });
});

window.cambiarTab = function(tipo) {
  const esIngreso = String(tipo).toLowerCase().includes('ingreso');
  const fg = document.getElementById('formGasto');
  const fi = document.getElementById('formIngreso');
  
  document.querySelectorAll('button[onclick*="cambiarTab"]').forEach(btn => {
    const esBtnIngreso = btn.textContent.toLowerCase().includes('ingreso');
    if (esIngreso === esBtnIngreso) {
      btn.className = "flex-1 py-2.5 text-xs font-bold rounded-xl bg-white shadow-sm text-slate-800 transition-all";
    } else {
      btn.className = "flex-1 py-2.5 text-xs font-bold rounded-xl text-slate-500 hover:text-slate-800 transition-all";
    }
  });

  if (fg && fi) {
    fg.classList.toggle('hidden', esIngreso);
    fi.classList.toggle('hidden', !esIngreso);
  }
};

/* CONTROLES DE MÉTODO DE PAGO EN FORMULARIO DE GASTO */
window.seleccionarMetodoPago = function(metodo) {
  const inputMetodo = document.getElementById('metodoPagoGasto');
  const btnEfec = document.getElementById('btnMetodoEfectivo');
  const btnTc = document.getElementById('btnMetodoTC');
  const divTc = document.getElementById('divSelectorTarjeta');
  const btnGuardar = document.getElementById('btnGuardarGasto');

  if (!inputMetodo) return;

  if (metodo === 'Tarjeta de Crédito') {
    const tarjetas = calcularEstadoTarjetas();
    if (tarjetas.length === 0) {
      toast('Primero agrega una tarjeta de crédito en Ajustes', false);
      window.mostrarVista('config');
      return;
    }
    inputMetodo.value = 'Tarjeta de Crédito';
    if (btnTc) btnTc.className = 'py-3 px-3 rounded-2xl border-2 border-indigo-600 bg-indigo-600 text-white text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md shadow-indigo-600/20';
    if (btnEfec) btnEfec.className = 'py-3 px-3 rounded-2xl border border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 text-xs font-bold flex items-center justify-center gap-2 transition-all';
    if (divTc) divTc.classList.remove('hidden');
    if (btnGuardar) {
      btnGuardar.innerText = 'Debitar de Tarjeta de Crédito';
      btnGuardar.className = 'w-full bg-indigo-600 active:scale-95 text-white font-bold py-4 rounded-2xl shadow-lg shadow-indigo-600/25 transition-all';
    }
    poblarSelectoresTarjetas();
    window.actualizarInfoSaldoTarjeta();
  } else {
    inputMetodo.value = 'Efectivo/Débito';
    if (btnEfec) btnEfec.className = 'py-3 px-3 rounded-2xl border-2 border-slate-900 bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-2 transition-all';
    if (btnTc) btnTc.className = 'py-3 px-3 rounded-2xl border border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 text-xs font-bold flex items-center justify-center gap-2 transition-all';
    if (divTc) divTc.classList.add('hidden');
    if (btnGuardar) {
      btnGuardar.innerText = 'Guardar Salida';
      btnGuardar.className = 'w-full bg-slate-900 active:scale-95 text-white font-bold py-4 rounded-2xl shadow-lg shadow-slate-900/20 transition-all';
    }
  }
};

function poblarSelectoresTarjetas() {
  const tarjetas = calcularEstadoTarjetas();
  const selForm = document.getElementById('tarjetaGasto');
  const selEdit = document.getElementById('editMovTarjeta');

  const optionsHtml = tarjetas.map(t => 
    `<option value="${t.id}">${esc(t.nombre)} (Disp: ${S(t.disponible)})</option>`
  ).join('');

  if (selForm) {
    const prev = selForm.value;
    selForm.innerHTML = optionsHtml;
    if (prev && tarjetas.some(t => String(t.id) === String(prev))) selForm.value = prev;
  }
  if (selEdit) {
    selEdit.innerHTML = optionsHtml;
  }
}

window.actualizarInfoSaldoTarjeta = function() {
  const sel = document.getElementById('tarjetaGasto');
  const info = document.getElementById('infoSaldoTarjeta');
  if (!sel || !info) return;

  const tarjetas = calcularEstadoTarjetas();
  const card = tarjetas.find(t => String(t.id) === String(sel.value));
  if (card) {
    info.innerText = `Disp: ${S(card.disponible)}`;
    info.className = `text-[10px] font-bold px-2 py-0.5 rounded-md border ${card.disponible < 0 ? 'bg-rose-50 text-rose-600 border-rose-200' : 'bg-white text-indigo-600 border-indigo-100'}`;
  }
};

window.registrarGastoConTarjeta = function(tarjetaId) {
  window.mostrarVista('registro');
  window.cambiarTab('gasto');
  window.seleccionarMetodoPago('Tarjeta de Crédito');
  const sel = document.getElementById('tarjetaGasto');
  if (sel && tarjetaId) {
    sel.value = tarjetaId;
    window.actualizarInfoSaldoTarjeta();
  }
  setTimeout(() => document.getElementById('montoGasto')?.focus(), 150);
};

function calcularRango() {
  const hoy = new Date(), o = periodo.offset;
  let desde, hasta, etiqueta;
  if (periodo.preset === 'dia') {
    desde = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + o); hasta = new Date(desde);
    etiqueta = o === 0 ? 'Hoy' : (o === -1 ? 'Ayer' : desde.toLocaleDateString('es-PE', { day: '2-digit', month: 'short' }));
  } else if (periodo.preset === 'semana') {
    const base = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + o * 7);
    const ds = (base.getDay() + 6) % 7;
    desde = new Date(base.getFullYear(), base.getMonth(), base.getDate() - ds);
    hasta = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate() + 6);
    etiqueta = dm(desde) + ' – ' + dm(hasta);
  } else if (periodo.preset === 'mes') {
    desde = new Date(hoy.getFullYear(), hoy.getMonth() + o, 1);
    hasta = new Date(hoy.getFullYear(), hoy.getMonth() + o + 1, 0);
    etiqueta = desde.toLocaleDateString('es-PE', { month: 'long', year: 'numeric' });
  } else if (periodo.preset === 'anio') {
    desde = new Date(hoy.getFullYear() + o, 0, 1); hasta = new Date(hoy.getFullYear() + o, 11, 31);
    etiqueta = 'Año ' + (hoy.getFullYear() + o);
  } else if (periodo.preset === 'rango') {
    desde = periodo.desde ? new Date(periodo.desde + 'T00:00:00') : new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    hasta = periodo.hasta ? new Date(periodo.hasta + 'T00:00:00') : hoy;
    etiqueta = dm(desde) + ' – ' + dm(hasta);
  } else {
    desde = new Date(2000, 0, 1); hasta = new Date(hoy.getFullYear() + 5, 11, 31); etiqueta = 'Historial';
  }
  return { desde: iso(desde), hasta: iso(hasta), etiqueta: etiqueta };
}

function pintarChips() {
  document.querySelectorAll('[data-preset]').forEach(b => b.classList.toggle('activo', b.dataset.preset === periodo.preset));
  const rp = document.getElementById('rangoPersonalizado');
  if(rp) rp.classList.toggle('hidden', periodo.preset !== 'rango');
  const fijo = periodo.preset === 'rango' || periodo.preset === 'todo';
  ['btnAnterior', 'btnSiguiente'].forEach(id => {
    const el = document.getElementById(id);
    if(el) { el.disabled = fijo; el.classList.toggle('opacity-30', fijo); }
  });
}

function asociarBotonesPeriodo() {
  document.querySelectorAll('[data-preset]').forEach(b => {
    b.removeEventListener('click', b._listener);
    b._listener = () => {
        periodo.preset = b.dataset.preset; 
        periodo.offset = 0; 
        pintarChips(); 
        if (periodo.preset === 'rango') {
            const hoy = new Date();
            if (!document.getElementById('fDesde').value) document.getElementById('fDesde').value = iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
            if (!document.getElementById('fHasta').value) document.getElementById('fHasta').value = iso(hoy);
            return;
        }
        cargarDashboard();
    };
    b.addEventListener('click', b._listener);
  });
}

window.moverPeriodo = function(p) { if(periodo.preset==='rango') return; periodo.offset += p; cargarDashboard(); }

window.aplicarRango = function() {
  const d = document.getElementById('fDesde').value;
  const h = document.getElementById('fHasta').value;
  if (!d || !h) { toast('Elige ambas fechas', false); return; }
  periodo.desde = d; periodo.hasta = h;
  cargarDashboard();
}

document.addEventListener('DOMContentLoaded', () => {
  inicializarModuloMetas();
  renderMetasAhorro();

  const badProtector = document.getElementById('notch-protector');
  if (badProtector) badProtector.remove();
  const badStyle = document.getElementById('mobile-notch-fix');
  if (badStyle) badStyle.remove();

  let vp = document.querySelector('meta[name="viewport"]');
  if (vp && !vp.content.includes('viewport-fit=cover')) {
      vp.content += ', viewport-fit=cover';
  }

  const candidatos = Array.from(document.querySelectorAll('div, header, nav')).filter(el => 
      el.textContent && el.textContent.includes('Wallet') && el.textContent.includes('MI SALDO')
  );
  
  if (candidatos.length > 0) {
      let headerWallet = candidatos[0];
      let curr = headerWallet;
      while(curr && curr !== document.body) {
          const pos = window.getComputedStyle(curr).position;
          if (pos === 'sticky' || pos === 'fixed') {
              headerWallet = curr;
              break;
          }
          curr = curr.parentElement;
      }
      headerWallet.classList.remove('notch-safe-header');
      headerWallet.style.top = '0px';
      headerWallet.style.paddingTop = 'max(22px, env(safe-area-inset-top))';
      headerWallet.style.height = 'auto';
      headerWallet.style.minHeight = 'fit-content';
      const bg = window.getComputedStyle(headerWallet).backgroundColor;
      if (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') {
          headerWallet.style.backgroundColor = '#ffffff';
      }
  }

  const nav = document.getElementById('navMovil');
  if (nav && window.ResizeObserver) {
    new ResizeObserver(() => {
      if (nav.offsetHeight) document.documentElement.style.setProperty('--nav-h', nav.offsetHeight + 'px');
    }).observe(nav);
  }

  const hoy = new Date();
  ['fechaGasto', 'fechaIngreso'].forEach(id => {
    const input = document.getElementById(id);
    if (input) {
      input.value = iso(hoy);
      const label = input.previousElementSibling;
      if (label && label.tagName === 'LABEL' && !label.querySelector('.btn-hoy')) {
        label.innerHTML += ` <button type="button" onclick="window.setFechaHoy('${id}')" class="btn-hoy text-sky-500 hover:text-sky-600 font-bold ml-1 text-[10px] lowercase tracking-normal">(hoy)</button>`;
      }
    }
  });

  const chipContainer = document.querySelector('[data-preset="dia"]')?.parentElement;
  if (chipContainer && !document.querySelector('[data-preset="rango"]')) {
      const btnRango = document.createElement('button');
      btnRango.dataset.preset = 'rango';
      btnRango.className = 'chip px-3.5 py-1.5 rounded-xl text-[11px] font-bold flex-shrink-0 transition-colors';
      btnRango.innerText = 'Rango';
      
      const etiquetaPer = document.getElementById('etiquetaPeriodo');
      if (etiquetaPer && etiquetaPer.parentNode === chipContainer) {
          chipContainer.insertBefore(btnRango, etiquetaPer);
      } else {
          chipContainer.appendChild(btnRango);
      }
  }

  const headerBox = chipContainer?.parentElement;
  if (headerBox && !document.getElementById('rangoPersonalizado')) {
      const rp = document.createElement('div');
      rp.id = 'rangoPersonalizado';
      rp.className = 'hidden mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-end gap-3 animate-fade-in';
      rp.innerHTML = `
        <div><label class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1 block">Desde</label><input type="date" id="fDesde" class="bg-slate-50 border border-slate-200 rounded-xl p-2 text-xs font-bold text-slate-700"></div>
        <div><label class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1 block">Hasta</label><input type="date" id="fHasta" class="bg-slate-50 border border-slate-200 rounded-xl p-2 text-xs font-bold text-slate-700"></div>
        <button onclick="window.aplicarRango()" class="bg-sky-500 active:scale-95 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-md transition-transform flex-shrink-0">Aplicar</button>
      `;
      headerBox.appendChild(rp);
  }

  asociarBotonesPeriodo();
  pintarChips();
  verificarAutenticacion();
});

function mostrarAvisoConexion(visible) {
  let aviso = document.getElementById('avisoConexion');
  if (!visible) { aviso?.remove(); return; }
  if (!aviso) {
    aviso = document.createElement('button');
    aviso.id = 'avisoConexion';
    aviso.type = 'button';
    aviso.className = 'fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-[45] w-11/12 max-w-sm bg-rose-600 text-white text-xs font-bold rounded-2xl px-4 py-3 shadow-2xl';
    aviso.onclick = () => window.cargarDashboard();
    document.body.appendChild(aviso);
  }
  aviso.innerText = datosCargados
    ? 'Sin conexión: las cifras pueden estar desactualizadas. Toca para reintentar.'
    : 'No se pudieron cargar tus datos. Las cifras en cero no son reales. Toca para reintentar.';
}

/* CARGA BLINDADA */
window.cargarDashboard = async function(silencioso = false) {
  try {
    const resultados = await Promise.all([
      safeQuerySupabase(() => fetchTodo('gastos')),
      safeQuerySupabase(() => fetchTodo('ingresos')),
      safeQuerySupabase(() => supabase.from('configuracion').select('*').limit(5000)),
      safeQuerySupabase(() => supabase.from('metas').select('*').order('id', { ascending: true })),
      safeQuerySupabase(() => supabase.from('tarjetas_credito').select('*').order('id', { ascending: true })),
      safeQuerySupabase(() => supabase.from('bcp_credito').select('*')),
      safeQuerySupabase(() => supabase.from('bbva_credito').select('*')),
      safeQuerySupabase(() => supabase.from('gastos_fijos').select('*').order('desde'))
    ]);

    // Si algo falla, no se reemplazan los datos anteriores por listas vacías
    const fallo = resultados.find(r => r.error);
    if (fallo) throw fallo.error;

    const [resG, resI, resC, resM, resT, resBcp, resBbva, resFijos] = resultados;
    cacheDatos.fijos = resFijos.data;
    cacheDatos.gastos = resG.data.map(normalizar);
    cacheDatos.ingresos = resI.data.map(normalizar);
    cacheDatos.configuracion = resC.data.map(normalizar);
    cacheDatos.metas = resM.data.map(normalizar);
    cacheDatos.tarjetas = resT.data.map(normalizar);
    cacheDatos.bcp = { tabla: 'bcp_credito', data: resBcp.data.map(normalizar) };
    cacheDatos.bbva_credito = { tabla: 'bbva_credito', data: resBbva.data.map(normalizar) };

    datosCargados = true;
    mostrarAvisoConexion(false);
    procesarYRenderizarDashboard();
  } catch (err) {
    console.error('Error en carga:', err);
    mostrarAvisoConexion(true);
  }
}

function ocultarModulosSinUso() {
  Array.from(document.querySelectorAll('h2, h3, div, span, p'))
    .filter(el => el.textContent && el.textContent.trim() === 'Camino sin deudas')
    .forEach(el => {
      const box = el.closest('.bg-white') || el.parentElement.parentElement;
      if (box) box.remove();
    });
}

function renderHeaderUsuario() {
  const dashView = document.getElementById('viewDash');
  if (!dashView) return;

  const estaOculto = dashView.classList.contains('hidden');
  dashView.className = 'w-full pb-24 lg:pb-8 px-4 max-w-7xl mx-auto' + (estaOculto ? ' hidden' : '');

  if (!usuarioActual) return;

  let headerDash = document.getElementById('headerDashUsuario');
  if (!headerDash) {
      headerDash = document.createElement('div');
      headerDash.id = 'headerDashUsuario';
      headerDash.className = 'flex justify-between items-center bg-white p-4 rounded-3xl border border-slate-200/80 shadow-sm mb-4 w-full mt-4';
      dashView.prepend(headerDash);
  }
  
  headerDash.innerHTML = `
    <div class="flex items-center gap-3">
      <div class="w-10 h-10 rounded-2xl bg-sky-500 text-white flex items-center justify-center font-bold text-base shadow-md shadow-sky-500/20">
        ${usuarioActual.charAt(0).toUpperCase()}
      </div>
      <div>
        <h3 class="text-sm font-bold text-slate-800">Hola, ${usuarioActual}</h3>
        <p class="text-[10px] text-slate-400">Sesión segura (Supabase Auth)</p>
      </div>
    </div>
    <button onclick="window.cerrarSesion()" class="bg-rose-50 hover:bg-rose-100 active:scale-95 text-rose-600 font-bold px-3.5 py-2 rounded-xl text-xs transition-all flex items-center gap-1.5 border border-rose-100">
      <i class="fa-solid fa-right-from-bracket"></i> <span class="hidden sm:inline">Salir</span>
    </button>`;
}

function garantizarContenedoresDashboard() {
  const dashView = document.getElementById('viewDash');
  if (!dashView) return;

  if (!document.getElementById('panelPresupuestos')) {
    let divPres = document.createElement('div');
    divPres.className = 'bg-white rounded-3xl p-4 border border-slate-200/80 shadow-sm mb-4 animate-fade-in';
    divPres.innerHTML = `
      <div class="flex justify-between items-center mb-3">
        <h3 class="text-xs font-bold text-slate-800 uppercase tracking-wider">Presupuestos por Categoría</h3>
        <span id="totalPresupuestos" class="text-xs font-bold text-slate-600">0.00 / 0.00</span>
      </div>
      <div class="w-full bg-slate-100 rounded-full h-1.5 mb-3">
        <div id="barraTotalPresupuestos" class="bg-sky-500 h-1.5 rounded-full transition-all" style="width: 0%"></div>
      </div>
      <div id="panelPresupuestos" class="space-y-3"></div>
    `;
    dashView.appendChild(divPres);
  }

  if (!document.getElementById('panelGrupos')) {
    let divGrp = document.createElement('div');
    divGrp.className = 'bg-white rounded-3xl p-4 border border-slate-200/80 shadow-sm mb-4 animate-fade-in';
    divGrp.innerHTML = `
      <h3 class="text-xs font-bold text-slate-800 uppercase tracking-wider mb-3">Gastos por Grupo</h3>
      <div id="panelGrupos" class="space-y-2"></div>
    `;
    dashView.appendChild(divGrp);
  }

  let panelMovCard = document.getElementById('panelMovimientos')?.closest('.bg-white') || document.querySelector('#viewDash .bg-white:last-child');
  if (panelMovCard && !document.getElementById('inputBusquedaMovimientos')) {
    const headerMov = panelMovCard.querySelector('h3, h2, p') || panelMovCard.firstElementChild;
    const barraFiltro = document.createElement('div');
    barraFiltro.className = 'flex flex-col sm:flex-row gap-2 mt-3 mb-3';
    barraFiltro.innerHTML = `
      <div class="relative flex-1">
        <span class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 text-xs">
          <i class="fa-solid fa-search"></i>
        </span>
        <input type="text" id="inputBusquedaMovimientos" oninput="window.filtrarMovimientosBusqueda(this.value)" placeholder="Buscar por categoría, tarjeta, detalle..." class="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-sky-500">
      </div>
      <button onclick="window.exportarCSV()" class="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold px-3.5 py-2 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 border border-emerald-200 flex-shrink-0">
        <i class="fa-solid fa-file-excel"></i> Exportar CSV
      </button>
    `;
    if (headerMov && headerMov.parentNode === panelMovCard && headerMov.nextSibling) {
      panelMovCard.insertBefore(barraFiltro, headerMov.nextSibling);
    } else {
      panelMovCard.prepend(barraFiltro);
    }
  }
}

function pintarFiltrosMov(panel, movimientos) {
  let caja = document.getElementById('filtrosMov');
  if (!caja) {
    caja = document.createElement('div');
    caja.id = 'filtrosMov';
    caja.className = 'mb-2';
    const clase = 'w-full min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-2 py-2 text-xs font-semibold text-slate-700';
    caja.innerHTML = `<div class="grid grid-cols-2 gap-2">
      ${['periodo', 'persona', 'categoria', 'tipo'].map(n => `<select data-filtro="${n}" aria-label="${n}" class="${clase}"></select>`).join('')}
      </div><p id="resumenMov" class="text-[11px] font-bold text-slate-500 mt-2"></p>`;
    panel.parentNode.insertBefore(caja, panel);
    caja.onchange = e => {
      filtroMov[e.target.dataset.filtro] = e.target.value;
      limiteMov = 50;
      procesarYRenderizarDashboard();
    };
  }
  const unicos = campo => [...new Set(movimientos.map(m => m[campo]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const opciones = {
    periodo: [['panel', 'Periodo de arriba'], ['todo', 'Todo el historial']],
    persona: [['', 'Ambos'], ...unicos('responsable').map(v => [v, v])],
    categoria: [['', 'Toda categoría'], ...unicos('categoria').map(v => [v, v])],
    tipo: [['', 'Todo tipo'], ['Ingreso', 'Ingresos'], ['Efectivo/Débito', 'Efectivo/Débito'], ['Tarjeta de Crédito', 'Con tarjeta'], ['Pago Tarjeta', 'Pagos de tarjeta']]
  };
  caja.querySelectorAll('select').forEach(sel => {
    const n = sel.dataset.filtro;
    sel.innerHTML = '';
    opciones[n].forEach(([v, t]) => sel.add(new Option(t, v)));
    asegurarOpcion(sel, filtroMov[n], filtroMov[n]);
    sel.value = filtroMov[n];
  });
}

window.verMasMovimientos = function() {
  limiteMov += 50;
  procesarYRenderizarDashboard();
};

window.filtrarMovimientosBusqueda = function(valor) {
  filtroBusquedaMovimientos = String(valor || '').toLowerCase().trim();
  limiteMov = 50;
  procesarYRenderizarDashboard();
}

window.exportarCSV = function() {
  const filtro = calcularRango();
  const fDesdeStr = filtro.desde;
  const fHastaStr = filtro.hasta;
  const mapaTarjetas = {};
  (cacheDatos.tarjetas || []).forEach(t => { mapaTarjetas[t.id] = t.nombre; });

  let lineas = ["ID,Tipo,Fecha,Categoria,Monto,Metodo_Pago,Tarjeta,Responsable,Detalle"];

  [...cacheDatos.gastos, ...cacheDatos.ingresos].forEach(m => {
    const fStr = m.fecha ? String(m.fecha).substring(0, 10) : '';
    if (fStr >= fDesdeStr && fStr <= fHastaStr) {
      const esGasto = m.descripcion !== undefined;
      const tipo = esGasto ? 'Gasto' : 'Ingreso';
      const metodo = esGasto ? (m.metodo_pago || 'Efectivo/Débito') : 'Ingreso';
      const tarjetaNombre = (esGasto && m.tarjeta_id) ? (mapaTarjetas[m.tarjeta_id] || '') : '';
      const detalle = m.descripcion || m.comentario || '';
      lineas.push([m.id, tipo, fStr, m.categoria, m.monto, metodo, tarjetaNombre, m.responsable || 'Jhonathan', detalle]
        .map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(','));
    }
  });

  const blob = new Blob(['\uFEFF' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `reporte_financiero_${fDesdeStr}_al_${fHastaStr}.csv`;
  a.click();
  toast('Reporte CSV exportado con éxito', true);
}

function procesarYRenderizarDashboard() {
  try {
    const filtro = calcularRango();
    const etiq = document.getElementById('etiquetaPeriodo');
    if(etiq) etiq.innerText = filtro.etiqueta;

    renderHeaderUsuario();
    poblarSelectoresTarjetas();
    ocultarModulosSinUso();
    garantizarContenedoresDashboard();

    const mapaTarjetas = {};
    (cacheDatos.tarjetas || []).forEach(t => { mapaTarjetas[t.id] = t.nombre; });

    const selGasto = document.getElementById('categoriaGasto');
    const selIng = document.getElementById('categoriaIngreso');
    const catGastoElegida = selGasto?.value;
    const catIngresoElegida = selIng?.value;
    if(selGasto) selGasto.innerHTML = '';
    if(selIng) selIng.innerHTML = '';

    const gruposG = {};
    const grupoDeCat = {};
    cacheDatos.configuracion.forEach(c => {
      const tipo = String(c.tipo || '').toLowerCase();
      if (tipo === 'gasto') {
        const grp = c.grupo || 'General';
        (gruposG[grp] = gruposG[grp] || []).push(c.categoria);
        grupoDeCat[c.categoria] = grp;
      }
    });

    for (const grp in gruposG) {
      const og = document.createElement('optgroup'); og.label = grp;
      gruposG[grp].forEach(cat => {
        const o = document.createElement('option'); o.value = cat; o.textContent = cat; og.appendChild(o);
      });
      if(selGasto) selGasto.appendChild(og);
    }

    cacheDatos.configuracion.filter(c => String(c.tipo || '').toLowerCase() === 'ingreso').forEach(c => {
      const o = document.createElement('option'); o.value = c.categoria; o.textContent = c.categoria;
      if(selIng) selIng.appendChild(o);
    });

    [[selGasto, catGastoElegida], [selIng, catIngresoElegida]].forEach(([sel, previo]) => {
      if (sel && previo && Array.from(sel.options).some(o => o.value === previo)) sel.value = previo;
    });

    // SALDO EFECTIVO / DÉBITO:
    // Los gastos cargados a 'Tarjeta de Crédito' NO restan del efectivo hasta que se haga un 'Pago Tarjeta'.
    let totalIngresos = 0, totalGastosEfectivo = 0;
    const statsResp = { 'Jhonathan': { in: 0, out: 0 }, 'Sindy': { in: 0, out: 0 } };

    cacheDatos.ingresos.forEach(i => {
      const m = Number(i.monto) || 0;
      totalIngresos += m;
      const resp = i.responsable || 'Jhonathan';
      if(statsResp[resp]) statsResp[resp].in += m;
    });

    cacheDatos.gastos.forEach(g => {
      const m = Number(g.monto) || 0;
      const metodo = String(g.metodo_pago || 'Efectivo/Débito').toLowerCase();
      const esCompraConTC = metodo === 'tarjeta de crédito';
      if (!esCompraConTC) {
        totalGastosEfectivo += m;
        const resp = g.responsable || 'Jhonathan';
        if(statsResp[resp]) statsResp[resp].out += m;
      }
    });

    let saldoHist = totalIngresos - totalGastosEfectivo;
    let saldoMiUsuario = 0;
    if (usuarioActual && statsResp[usuarioActual]) {
        saldoMiUsuario = statsResp[usuarioActual].in - statsResp[usuarioActual].out;
    }

    if(document.getElementById('saldoDisponible')) document.getElementById('saldoDisponible').innerText = S(saldoHist);
    if(document.getElementById('sbSaldo')) document.getElementById('sbSaldo').innerText = S(saldoMiUsuario);
    
    if(document.getElementById('sbSaldoMovil')) {
        const elMovil = document.getElementById('sbSaldoMovil');
        elMovil.innerText = S(saldoMiUsuario);
        if (elMovil.previousElementSibling) elMovil.previousElementSibling.innerText = 'MI SALDO';
    }

    if(document.getElementById('sbIngresos')) document.getElementById('sbIngresos').innerText = (statsResp[usuarioActual]?.in || 0).toLocaleString('es-PE', { minimumFractionDigits: 2 });
    if(document.getElementById('sbGastos')) document.getElementById('sbGastos').innerText = (statsResp[usuarioActual]?.out || 0).toLocaleString('es-PE', { minimumFractionDigits: 2 });

    if(document.getElementById('jhoSaldo')) document.getElementById('jhoSaldo').innerText = S(statsResp['Jhonathan'].in - statsResp['Jhonathan'].out);
    if(document.getElementById('sinSaldo')) document.getElementById('sinSaldo').innerText = S(statsResp['Sindy'].in - statsResp['Sindy'].out);

    const fDesdeStr = filtro.desde;
    const fHastaStr = filtro.hasta;

    let ingresosPeriodo = 0, gastosPeriodo = 0;
    let gastosPeriodoEfec = 0, gastosPeriodoTC = 0;
    let gastosPorCat = {}, gastosPorGrupo = {};
    let ingresosPorRespCat = { 'Jhonathan': {}, 'Sindy': {} };
    let ingresosPorResp = { 'Jhonathan': 0, 'Sindy': 0 };
    let movimientos = [];

    cacheDatos.ingresos.forEach(i => {
      const fStr = i.fecha ? String(i.fecha).substring(0, 10) : '';
      const m = Number(i.monto) || 0;
      const resp = i.responsable || 'Jhonathan';
      const cat = i.categoria || 'Otros';
      
      if (fStr >= fDesdeStr && fStr <= fHastaStr) {
        ingresosPeriodo += m;
        if(ingresosPorResp[resp] !== undefined) ingresosPorResp[resp] += m;
        const targetUser = ingresosPorRespCat[resp] ? resp : 'Jhonathan';
        ingresosPorRespCat[targetUser][cat] = (ingresosPorRespCat[targetUser][cat] || 0) + m;
      }
      movimientos.push({ id: i.id, tipo: 'Ingreso', fecha: fStr, categoria: cat, monto: m, responsable: resp, detalle: i.comentario || i.descripcion || '', metodo_pago: 'Ingreso', tarjeta_nombre: '' });
    });

    cacheDatos.gastos.forEach(g => {
      const fStr = g.fecha ? String(g.fecha).substring(0, 10) : '';
      const m = Number(g.monto) || 0;
      const resp = g.responsable || 'Jhonathan';
      const cat = g.categoria || 'Otros';
      const metodo = g.metodo_pago || 'Efectivo/Débito';
      const metodoLower = String(metodo).toLowerCase();
      const esPagoTC = metodoLower === 'pago tarjeta';
      const esCompraTC = metodoLower === 'tarjeta de crédito';
      const tarjetaNombre = g.tarjeta_id ? (mapaTarjetas[g.tarjeta_id] || 'Tarjeta') : '';
      
      if (fStr >= fDesdeStr && fStr <= fHastaStr && !esPagoTC) {
        gastosPeriodo += m;
        if (esCompraTC) gastosPeriodoTC += m;
        else gastosPeriodoEfec += m;

        gastosPorCat[cat] = (gastosPorCat[cat] || 0) + m;
        const grp = grupoDeCat[cat] || 'General';
        if (!gastosPorGrupo[grp]) gastosPorGrupo[grp] = { total: 0, subcats: {} };
        gastosPorGrupo[grp].total += m;
        gastosPorGrupo[grp].subcats[cat] = (gastosPorGrupo[grp].subcats[cat] || 0) + m;
      }
      movimientos.push({ id: g.id, tipo: 'Gasto', fecha: fStr, categoria: cat, monto: m, responsable: resp, detalle: g.descripcion || '', metodo_pago: metodo, tarjeta_nombre: tarjetaNombre });
    });

    if(document.getElementById('periodoIngresos')) document.getElementById('periodoIngresos').innerText = S(ingresosPeriodo);
    if(document.getElementById('periodoGastos')) document.getElementById('periodoGastos').innerText = S(gastosPeriodo);
    if(document.getElementById('desgloseMetodoPeriodo')) {
      document.getElementById('desgloseMetodoPeriodo').innerText = `Efec: ${S(gastosPeriodoEfec)} · TC: ${S(gastosPeriodoTC)}`;
    }
    if(document.getElementById('periodoJhoIn')) document.getElementById('periodoJhoIn').innerText = 'Jho: ' + S(ingresosPorResp['Jhonathan'] || 0);
    if(document.getElementById('periodoSinIn')) document.getElementById('periodoSinIn').innerText = 'Sin: ' + S(ingresosPorResp['Sindy'] || 0);

    const resPer = ingresosPeriodo - gastosPeriodo;
    const elRes = document.getElementById('periodoResultado');
    if(elRes) {
      elRes.innerText = (resPer >= 0 ? 'Te quedan ' : 'Vas sobre-gastado ') + S(Math.abs(resPer));
      elRes.className = 'text-[10px] mt-1 font-bold ' + (resPer >= 0 ? 'text-emerald-600' : 'text-rose-600');
    }

    // Inyección de Ingresos por Categoría
    let panelIngCat = document.getElementById('panelIngresosCat');
    const contenedorDestino = document.getElementById('contenedorIngresosCategoria');
    
    if (!panelIngCat && contenedorDestino) {
        contenedorDestino.innerHTML = `
            <div class="bg-white rounded-3xl p-4 border border-slate-200/80 shadow-sm flex flex-col h-full min-h-[140px] animate-fade-in">
              <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">Ingresos por Categoría</p>
              <div id="panelIngresosCat" class="flex flex-col gap-1.5 overflow-y-auto scroll-fino pr-1 flex-1 max-h-[150px] lg:max-h-[200px]"></div>
            </div>
        `;
        panelIngCat = document.getElementById('panelIngresosCat');
    }

    if (panelIngCat) {
        panelIngCat.innerHTML = '';
        ['Jhonathan', 'Sindy'].forEach(resp => {
            const catsUser = ingresosPorRespCat[resp] || {};
            const arrIngUser = Object.keys(catsUser).map(c => ({ cat: c, monto: catsUser[c] })).sort((a,b) => b.monto - a.monto);

            if(arrIngUser.length > 0) {
                panelIngCat.innerHTML += `<div class="mb-1 mt-1"><p class="text-[9px] font-bold text-slate-500 uppercase tracking-wider"><i class="fa-solid fa-user mr-1 text-emerald-500"></i>${resp} (${S(ingresosPorResp[resp])})</p></div>`;
                const maxI = arrIngUser[0]?.monto || 1;
                arrIngUser.forEach(i => {
                    panelIngCat.innerHTML += `
                    <div class="mb-1.5 pl-2 border-l-2 border-emerald-200">
                      <div class="flex justify-between items-center text-[10px] mb-0.5">
                        <span class="font-bold text-slate-700 truncate pr-1">${esc(i.cat)}</span>
                        <span class="text-slate-500 font-medium">${S(i.monto)}</span>
                      </div>
                      <div class="w-full bg-slate-50 rounded-full h-1">
                        <div class="bg-emerald-400 h-1 rounded-full transition-all" style="width:${(i.monto/maxI)*100}%"></div>
                      </div>
                    </div>`;
                });
            }
        });
        if(panelIngCat.innerHTML === '') panelIngCat.innerHTML = '<p class="text-[10px] text-slate-400 py-2">No hay ingresos registrados en este rango.</p>';
    }

    let totalTopeGlobal = 0, totalGastadoGlobal = 0;
    const panelPres = document.getElementById('panelPresupuestos');
    if(panelPres) {
      panelPres.innerHTML = '';
      cacheDatos.configuracion.filter(c => String(c.tipo || '').toLowerCase() === 'gasto' && Number(c.presupuesto) > 0).forEach(c => {
        const tope = Number(c.presupuesto);
        const gastado = gastosPorCat[c.categoria] || 0;
        totalTopeGlobal += tope; 
        totalGastadoGlobal += gastado;
        const porc = tope > 0 ? (gastado / tope) * 100 : 0;
        const color = porc > 100 ? 'bg-rose-500' : (porc > 75 ? 'bg-amber-500' : 'bg-sky-500');
        
        panelPres.innerHTML += `<div>
          <div class="flex justify-between items-end mb-1">
            <span class="text-[11px] font-bold text-slate-700">${esc(c.categoria)}</span>
            <span class="text-[10px] text-slate-500 font-medium">${S(gastado)} / ${S(tope)}</span>
          </div>
          <div class="w-full bg-slate-100 rounded-full h-1.5"><div class="${color} h-1.5 rounded-full transition-all" style="width:${Math.min(porc, 100)}%"></div></div>
        </div>`;
      });
      if(panelPres.innerHTML === '') panelPres.innerHTML = '<p class="text-xs text-slate-400">No hay presupuestos definidos.</p>';
    }

    if(document.getElementById('totalPresupuestos')) {
        document.getElementById('totalPresupuestos').innerText = totalGastadoGlobal.toLocaleString('es-PE', {minimumFractionDigits:2}) + ' / ' + totalTopeGlobal.toLocaleString('es-PE', {minimumFractionDigits:2});
    }
    const barraPres = document.getElementById('barraTotalPresupuestos');
    const porcGlobal = totalTopeGlobal > 0 ? (totalGastadoGlobal / totalTopeGlobal) * 100 : 0;
    if(barraPres) {
        barraPres.style.width = Math.min(porcGlobal, 100) + '%';
        barraPres.className = porcGlobal > 100 ? 'bg-rose-500 h-1.5 rounded-full transition-all' : (porcGlobal > 75 ? 'bg-amber-500 h-1.5 rounded-full transition-all' : 'bg-sky-500 h-1.5 rounded-full transition-all');
    }

    const panelGrp = document.getElementById('panelGrupos');
    if(panelGrp) {
      panelGrp.innerHTML = '';
      const arrGrp = Object.keys(gastosPorGrupo).map(g => ({ grupo: g, ...gastosPorGrupo[g] })).sort((a,b) => b.total - a.total);
      const maxG = arrGrp[0]?.total || 1;
      
      if (arrGrp.length === 0 || (arrGrp.length === 1 && arrGrp[0].total === 0)) {
          panelGrp.innerHTML = '<p class="text-[11px] text-slate-400">No hay gastos en este periodo.</p>';
      } else {
          arrGrp.forEach(g => {
            if (g.total > 0) {
                let subHtml = '';
                const subs = Object.keys(g.subcats).map(k => ({cat: k, monto: g.subcats[k]})).sort((a,b) => b.monto - a.monto);
                
                subs.forEach(s => {
                    if (s.monto > 0) {
                        const movsCat = cacheDatos.gastos.filter(item => {
                            const fStr = item.fecha ? String(item.fecha).substring(0, 10) : '';
                            const esPagoTC = String(item.metodo_pago || '').toLowerCase() === 'pago tarjeta';
                            return !esPagoTC && item.categoria === s.cat && fStr >= fDesdeStr && fStr <= fHastaStr;
                        }).sort((a, b) => {
                            const fA = a.fecha || '';
                            const fB = b.fecha || '';
                            if (fA === fB) return b.id - a.id;
                            return fB > fA ? 1 : -1;
                        });

                        let movsHtml = '';
                        movsCat.forEach(m => {
                            const esTC = String(m.metodo_pago || '').toLowerCase() === 'tarjeta de crédito';
                            const badgeTc = esTC ? `<span class="text-[8px] font-bold bg-indigo-50 text-indigo-600 border border-indigo-200 px-1.5 py-0.5 rounded ml-1"><i class="fa-solid fa-credit-card"></i> ${esc(mapaTarjetas[m.tarjeta_id] || 'TC')}</span>` : '';
                            movsHtml += `
                            <div class="bg-white p-2 rounded-xl border border-slate-200/60 text-[10px] mb-1.5 flex items-center justify-between gap-2 shadow-2xs">
                                <div class="min-w-0 flex-1">
                                    <p class="font-bold text-slate-800 truncate">${esc(m.descripcion || 'Sin detalle')} ${badgeTc}</p>
                                    <p class="text-[9px] text-slate-400">${esc(m.fecha)} · <i class="fa-solid fa-user text-sky-500"></i> ${esc(m.responsable || 'Jhonathan')}</p>
                                </div>
                                <div class="text-right flex items-center gap-2 flex-shrink-0">
                                    <span class="font-bold text-slate-800">${S(m.monto)}</span>
                                    <button onclick="window.editarMov(${m.id}, 'Gasto')" class="bg-slate-100 hover:bg-sky-50 hover:text-sky-600 text-slate-600 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 font-bold border border-slate-200" title="Editar movimiento">
                                        <i class="fa-solid fa-pen text-[9px]"></i> Editar
                                    </button>
                                </div>
                            </div>`;
                        });

                        subHtml += `
                        <details class="group/sub rounded-xl bg-slate-50 p-2 mb-1.5 border border-slate-200/60 transition-colors">
                            <summary class="flex justify-between items-center text-[11px] cursor-pointer list-none select-none">
                                <span class="font-bold text-slate-700 flex items-center gap-1.5">
                                    <i class="fa-solid fa-chevron-right text-[9px] text-slate-400 group-open/sub:rotate-90 transition-transform"></i> 
                                    ${esc(s.cat)}
                                </span>
                                <span class="text-slate-600 font-bold">${S(s.monto)}</span>
                            </summary>
                            <div class="mt-2 pt-2 border-t border-slate-200/60 space-y-1 max-h-52 overflow-y-auto pr-1">
                                ${movsHtml || '<p class="text-[10px] text-slate-400 text-center py-1">No hay movimientos en este periodo.</p>'}
                            </div>
                        </details>`;
                    }
                });

                panelGrp.innerHTML += `
                <details class="group rounded-2xl bg-white p-3 mb-2.5 border border-slate-200/80 hover:border-slate-300 transition-colors shadow-xs">
                    <summary class="flex flex-col cursor-pointer list-none outline-none select-none">
                        <div class="flex justify-between items-center text-xs mb-1.5">
                            <span class="font-bold text-slate-800 flex items-center gap-2"><i class="fa-solid fa-chevron-right text-[10px] text-slate-400 group-open:rotate-90 transition-transform"></i> ${esc(g.grupo)}</span>
                            <span class="text-slate-800 font-black">${S(g.total)}</span>
                        </div>
                        <div class="w-full bg-slate-100 rounded-full h-1.5">
                            <div class="bg-slate-800 h-1.5 rounded-full transition-all" style="width:${(g.total/maxG)*100}%"></div>
                        </div>
                    </summary>
                    <div class="mt-3 space-y-1 pt-1">
                        ${subHtml}
                    </div>
                </details>`;
            }
          });
      }
    }

    const panelMov = document.getElementById('panelMovimientos');
    if(panelMov) {
      panelMov.innerHTML = '';
      movimientos.sort((a,b) => {
        const fA = a.fecha || '';
        const fB = b.fecha || '';
        if (fA === fB) return b.id - a.id;
        return fB > fA ? 1 : -1;
      });

      pintarFiltrosMov(panelMov, movimientos);
      const rango = calcularRango();
      const tipoDe = m => m.tipo === 'Ingreso' ? 'Ingreso' : (m.metodo_pago || 'Efectivo/Débito');
      const filtrados = movimientos.filter(m => {
        const fecha = String(m.fecha || '').substring(0, 10);
        if (filtroMov.periodo === 'panel' && (fecha < rango.desde || fecha > rango.hasta)) return false;
        if (filtroMov.persona && m.responsable !== filtroMov.persona) return false;
        if (filtroMov.categoria && m.categoria !== filtroMov.categoria) return false;
        if (filtroMov.tipo && tipoDe(m).toLowerCase() !== filtroMov.tipo.toLowerCase()) return false;
        if (!filtroBusquedaMovimientos) return true;
        const texto = `${m.categoria} ${m.responsable} ${m.detalle} ${m.metodo_pago} ${m.tarjeta_nombre}`.toLowerCase();
        return texto.includes(filtroBusquedaMovimientos);
      });

      if (filtrados.length === 0) {
          panelMov.innerHTML = '<p class="text-[11px] text-slate-400 py-2">No se encontraron movimientos con ese criterio.</p>';
      } else {
          filtrados.slice(0, limiteMov).forEach(m => {
            const ing = m.tipo === 'Ingreso';
            const metodoLower = String(m.metodo_pago || '').toLowerCase();
            const esTC = metodoLower === 'tarjeta de crédito';
            const esPagoTC = metodoLower === 'pago tarjeta';

            let iconBg = ing ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : 'bg-rose-50 text-rose-600 border-rose-100';
            let iconClass = ing ? 'fa-arrow-down' : 'fa-arrow-up';
            let badgeMetodo = '';

            if (esTC) {
              iconBg = 'bg-indigo-50 text-indigo-600 border-indigo-100';
              iconClass = 'fa-credit-card';
              badgeMetodo = `<span class="inline-flex items-center gap-1 text-[8px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.2 rounded ml-1"><i class="fa-solid fa-credit-card"></i> ${esc(m.tarjeta_nombre || 'TC')}</span>`;
            } else if (esPagoTC) {
              iconBg = 'bg-sky-50 text-sky-600 border-sky-100';
              iconClass = 'fa-money-bill-transfer';
              badgeMetodo = `<span class="inline-flex items-center gap-1 text-[8px] font-bold bg-sky-50 text-sky-700 border border-sky-200 px-1.5 py-0.2 rounded ml-1">Pago TC</span>`;
            }

            panelMov.innerHTML += `
              <div class="flex items-center gap-3 py-2.5 border-b border-slate-50 last:border-0 cursor-pointer hover:bg-slate-50 rounded-lg px-2 -mx-2 transition-colors group" onclick="editarMov(${m.id}, '${m.tipo}')">
                <div class="w-8 h-8 rounded-xl flex items-center justify-center ${iconBg} flex-shrink-0 text-xs font-bold shadow-sm border">
                  <i class="fa-solid ${iconClass}"></i>
                </div>
                <div class="flex-1 min-w-0">
                  <p class="text-[11px] font-bold text-slate-800 truncate leading-tight">${esc(m.categoria)}${badgeMetodo}</p>
                  <p class="text-[9px] text-slate-400 truncate mt-0.5">${esc(m.fecha)} · ${esc(m.responsable)} ${m.detalle ? '· '+esc(m.detalle) : ''}</p>
                </div>
                <div class="text-right flex flex-col justify-center items-end gap-1">
                  <span class="text-[11px] font-bold block ${ing ? 'text-emerald-600' : (esTC ? 'text-indigo-700' : 'text-slate-800')}">${ing ? '+' : '−'}${S(m.monto)}</span>
                  <span class="text-[9px] font-bold text-slate-400 bg-slate-100 hover:bg-sky-50 hover:text-sky-600 hover:border-sky-200 transition-colors flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200"><i class="fa-solid fa-pen"></i> Editar</span>
                </div>
              </div>`;
          });
          if (filtrados.length > limiteMov) {
            panelMov.insertAdjacentHTML('beforeend', `<button type="button" onclick="window.verMasMovimientos()" class="w-full mt-2 py-3 rounded-xl bg-slate-100 text-xs font-bold text-slate-600">Ver más (${filtrados.length - limiteMov} restantes)</button>`);
          }
      }

      // Totales de lo filtrado (los pagos de tarjeta no se cuentan dos veces)
      const suma = lista => lista.reduce((a, m) => a + (Number(m.monto) || 0), 0);
      const entradas = suma(filtrados.filter(m => m.tipo === 'Ingreso'));
      const salidas = suma(filtrados.filter(m => m.tipo !== 'Ingreso' && (filtroMov.tipo === 'Pago Tarjeta' || tipoDe(m).toLowerCase() !== 'pago tarjeta')));
      document.getElementById('resumenMov').textContent = `${filtrados.length} movimientos · Ingresos ${S(entradas)} · ${filtroMov.tipo === 'Pago Tarjeta' ? 'Pagos' : 'Gastos'} ${S(salidas)}`;
    }

    renderConfiguracion();
    renderFondos();
    renderPorPagar(saldoHist);
    renderGastosFijos();
    renderAnalisis();
    if(window.renderMetasAhorro) window.renderMetasAhorro();

    // Si el usuario tiene abierta la pestaña de Créditos, actualizarla al instante
    const viewDeudas = document.getElementById('viewDeudas');
    if (viewDeudas && !viewDeudas.classList.contains('hidden')) {
      window.cargarModuloCreditosDetallado();
    }
  } catch (err) {
    console.error("Error en renderizado:", err);
  }
}

/* RESUMEN EN PANEL PRINCIPAL: SOLO PRÉSTAMOS EN CUOTAS (BCP CRÉDITO Y BBVA CRÉDITO) */
/* Lo que vence en los próximos 30 días (más lo atrasado) */
function renderPorPagar(saldo) {
  const vistaPagos = document.getElementById('viewPagos');
  if (!vistaPagos) return;
  let panel = document.getElementById('panelPorPagar');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'panelPorPagar';
    panel.className = 'bg-white rounded-3xl border border-slate-200/80 shadow-sm p-4 w-full';
    vistaPagos.prepend(panel);
  }

  const hoy = new Date();
  const hoyIso = iso(hoy);
  const limite = iso(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 30));
  // Fecha con ese día del mes (31 pasa al último día en meses cortos)
  const fechaDia = (anio, mes, dia) => new Date(anio, mes, Math.min(dia, new Date(anio, mes + 1, 0).getDate()));
  const items = [];

  calcularEstadoTarjetas().forEach(t => {
    const corte = Number(t.dia_corte), pago = Number(t.dia_pago);
    if (!corte || !pago) {
      if (t.consumido > 0) items.push({ nombre: t.nombre, fecha: '', monto: t.consumido, fondo: 0, tarjeta: t.id });
      return;
    }
    let ult = fechaDia(hoy.getFullYear(), hoy.getMonth(), corte);
    if (iso(ult) > hoyIso) ult = fechaDia(hoy.getFullYear(), hoy.getMonth() - 1, corte);
    let vence = fechaDia(ult.getFullYear(), ult.getMonth(), pago);
    if (vence <= ult) vence = fechaDia(ult.getFullYear(), ult.getMonth() + 1, pago);
    const despues = t.movimientosTarjeta
      .filter(m => m.tipo_tc === 'compra' && String(m.fecha).substring(0, 10) > iso(ult))
      .reduce((a, m) => a + (Number(m.monto) || 0), 0);
    const monto = t.consumoInicial + t.comprasTc - despues - t.pagosTc;
    if (monto > 0.005) items.push({ nombre: t.nombre, fecha: iso(vence), monto, fondo: 0, tarjeta: t.id });
  });

  [['bcp', 'BCP Crédito'], ['bbva_credito', 'BBVA Crédito']].forEach(([clave, nombre]) => {
    const cuotas = cacheDatos[clave]?.data || [];
    const estado = c => String(c.pagado || '').toLowerCase().trim();
    const valor = c => Number(c.monto || c.cuota || 0);
    let fondo = cacheDatos.gastos
      .filter(g => String(g.categoria || '').toLowerCase().trim() === nombre.toLowerCase())
      .reduce((a, g) => a + (Number(g.monto) || 0), 0)
      - cuotas.filter(c => estado(c) === 'fondo').reduce((a, c) => a + valor(c), 0);
    cuotas
      .filter(c => !['fondo', 'pagado', 'si', 'sí', 'true', '1'].includes(estado(c)))
      .map(c => ({ c, fecha: String(c.proximo_vencimiento || '').substring(0, 10) }))
      .filter(x => x.fecha && x.fecha <= limite)
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
      .forEach(({ c, fecha }) => {
        const cubierto = Math.max(0, Math.min(fondo, valor(c)));
        fondo -= cubierto;
        items.push({ nombre, fecha, monto: valor(c), fondo: cubierto, tabla: cacheDatos[clave].tabla, cuota: c.id });
      });
  });

  (cacheDatos.fijos || []).forEach(f => {
    const [a, m, d] = f.desde.split('-').map(Number);
    for (let n = 0; ; n++) {
      const fecha = iso(fechaDia(a, m - 1 + n, d));
      if (fecha > limite) break;
      const periodo = fecha.substring(0, 7);
      const pagado = cacheDatos.gastos.some(g => g.gasto_fijo_id === f.id && g.periodo === periodo);
      if (!pagado) items.push({ nombre: etiquetaFijo(f), fecha, monto: Number(f.monto), fondo: 0, fijo: f.id, periodo });
    }
  });

  items.sort((a, b) => (a.fecha || '9999').localeCompare(b.fecha || '9999'));
  const falta = items.reduce((a, i) => a + i.monto - i.fondo, 0);
  const libre = saldo - falta;

  const filas = items.map(i => {
    const atrasado = i.fecha && i.fecha < hoyIso;
    const cuando = !i.fecha ? 'Sin fecha: completa corte y pago'
      : `${atrasado ? 'Venció' : i.fecha === hoyIso ? 'Vence hoy' : 'Vence'} ${i.fecha.split('-').reverse().join('/')}`;
    return `<div class="flex justify-between gap-3 py-2 border-b border-slate-100">
      <div><p class="text-xs font-bold text-slate-800">${esc(i.nombre)}</p>
      <p class="text-[10px] ${atrasado ? 'text-rose-600 font-bold' : 'text-slate-400'}">${cuando}${i.fondo > 0 ? ` · fondo cubre ${S(i.fondo)}` : ''}</p></div>
      <div class="text-right whitespace-nowrap"><p class="text-xs font-bold text-slate-800">${S(i.monto)}</p>
      ${i.fijo ? `<button type="button" onclick="window.pagarGastoFijo(${i.fijo}, '${i.periodo}')" class="mt-1 text-[10px] font-bold text-white bg-emerald-600 rounded-lg px-3 py-1">Pagar</button>` : ''}
      ${i.tarjeta ? `<button type="button" onclick="window.pagarTarjetaPendiente(${Number(i.tarjeta)}, ${i.monto.toFixed(2)})" class="mt-1 text-[10px] font-bold text-white bg-emerald-600 rounded-lg px-3 py-1">Pagar</button>` : ''}
      ${i.cuota ? `<button type="button" onclick="window.pagarCuotaPendiente('${i.tabla}', ${Number(i.cuota)}, '${i.nombre}', ${i.monto}, ${i.fondo})" class="mt-1 text-[10px] font-bold text-white bg-emerald-600 rounded-lg px-3 py-1">Pagar</button>` : ''}</div></div>`;
  }).join('');

  panel.innerHTML = `<h3 class="text-sm font-bold text-slate-800 mb-1">Por pagar · próximos 30 días</h3>
    ${filas || '<p class="text-xs text-slate-400 py-2">No hay pagos pendientes.</p>'}
    <div class="flex justify-between text-xs mt-3 text-slate-500"><span>Falta cubrir con el saldo</span><b>${S(falta)}</b></div>
    <div class="flex justify-between text-sm mt-1 font-bold ${libre < 0 ? 'text-rose-600' : 'text-emerald-600'}"><span>${libre < 0 ? 'Te faltaría' : 'Queda libre'}</span><span>${S(Math.abs(libre))}</span></div>`;
}

/* Comparación de 6 meses y analista automático (reglas sobre tus datos) */
let analisisPersona = '';
function renderAnalisis() {
  const vista = document.getElementById('viewAnalisis');
  if (!vista) return;
  const hoy = new Date();
  const deQuien = x => !analisisPersona || x.responsable === analisisPersona;
  // Los pagos de tarjeta se excluyen: la compra ya se contó
  const gastos = cacheDatos.gastos.filter(g => deQuien(g) && String(g.metodo_pago || '').toLowerCase() !== 'pago tarjeta');
  const ingresos = cacheDatos.ingresos.filter(deQuien);
  const total = l => l.reduce((a, x) => a + (Number(x.monto) || 0), 0);
  const delMes = (l, mes) => l.filter(x => String(x.fecha || '').startsWith(mes));

  const meses = [5, 4, 3, 2, 1, 0].map(n => {
    const f = new Date(hoy.getFullYear(), hoy.getMonth() - n, 1);
    const clave = iso(f).substring(0, 7);
    return { clave, nombre: f.toLocaleDateString('es-PE', { month: 'short' }), in: total(delMes(ingresos, clave)), out: total(delMes(gastos, clave)) };
  });
  const actual = meses[5], previo = meses[4];
  const tope = Math.max(1, ...meses.flatMap(m => [m.in, m.out]));

  // Comparación justa: mes anterior solo hasta el mismo día (completo si hoy es fin de mes)
  const esFinDeMes = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1).getDate() === 1;
  const hastaDia = l => l.filter(x => esFinDeMes || Number(String(x.fecha).substring(8, 10)) <= hoy.getDate());
  const porCategoria = lista => lista.reduce((o, g) => { o[g.categoria] = (o[g.categoria] || 0) + (Number(g.monto) || 0); return o; }, {});
  const ahora = porCategoria(delMes(gastos, actual.clave));
  const antes = porCategoria(hastaDia(delMes(gastos, previo.clave)));
  const cambios = [...new Set([...Object.keys(ahora), ...Object.keys(antes)])]
    .map(c => ({ c, ahora: ahora[c] || 0, antes: antes[c] || 0, dif: (ahora[c] || 0) - (antes[c] || 0) }))
    .filter(x => Math.abs(x.dif) >= 1)
    .sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif));

  const notas = [];
  const balance = actual.in - actual.out;
  if (!actual.in && !actual.out) notas.push('Aún no hay movimientos este mes.');
  else if (balance < 0) notas.push(`⚠️ Este mes se gastó ${S(-balance)} más de lo que ingresó.`);
  else notas.push(`✅ Este mes quedan ${S(balance)} de margen (${actual.in ? Math.round(balance / actual.in * 100) : 0}% de los ingresos).`);
  const totalAntes = total(hastaDia(delMes(gastos, previo.clave)));
  if (totalAntes > 0) {
    const pct = Math.round((actual.out - totalAntes) / totalAntes * 100);
    notas.push(pct === 0 ? 'El gasto va igual que el mes anterior.' : `El gasto va ${Math.abs(pct)}% ${pct > 0 ? 'por encima' : 'por debajo'} del mes anterior a estas fechas.`);
  }
  const mayor = Object.entries(ahora).sort((a, b) => b[1] - a[1])[0];
  if (mayor && actual.out) notas.push(`La categoría más grande es ${mayor[0]}: ${S(mayor[1])} (${Math.round(mayor[1] / actual.out * 100)}% del gasto).`);
  const subida = cambios.filter(x => x.dif > 0).sort((a, b) => b.dif - a.dif)[0];
  if (subida && totalAntes > 0) notas.push(`Lo que más subió es ${subida.c}: ${S(subida.dif)} más.`);
  // Los presupuestos son del hogar, por eso solo se evalúan con "Ambos"
  if (!analisisPersona) {
    const excedidas = cacheDatos.configuracion
      .filter(c => c.tipo === 'Gasto' && Number(c.presupuesto) > 0 && (ahora[c.categoria] || 0) > Number(c.presupuesto))
      .map(c => `${c.categoria} (+${S(ahora[c.categoria] - Number(c.presupuesto))})`);
    if (excedidas.length) notas.push(`Presupuestos superados: ${excedidas.join(', ')}.`);
  }
  const conDatos = meses.slice(0, 5).filter(m => m.out > 0);
  if (conDatos.length) notas.push(`Promedio de gasto en meses anteriores con registros: ${S(total(conDatos.map(m => ({ monto: m.out }))) / conDatos.length)}.`);

  const tarjeta = (titulo, cuerpo) => `<div class="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-4 mb-4"><h3 class="text-sm font-bold text-slate-800 mb-3">${titulo}</h3>${cuerpo}</div>`;
  const barra = (valor, color) => `<div class="w-3 rounded-t ${color}" style="height:${Math.round(valor / tope * 100)}%"></div>`;

  vista.innerHTML = `
    <select id="analisisPersona" class="w-full mb-4 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold">
      <option value="">Ambos</option><option>Jhonathan</option><option>Sindy</option></select>`
    + tarjeta('🧠 Analista', notas.map(n => `<p class="text-xs text-slate-600 py-1.5 border-b border-slate-100 last:border-0">${esc(n)}</p>`).join(''))
    + tarjeta('Últimos 6 meses', `<div class="flex justify-between gap-1">${meses.map(m => `
        <div class="flex-1 text-center"><div class="h-32 flex items-end justify-center gap-1">${barra(m.in, 'bg-emerald-500')}${barra(m.out, 'bg-rose-500')}</div>
        <p class="text-[10px] font-bold text-slate-500 mt-1">${m.nombre}</p></div>`).join('')}</div>
      <p class="text-[10px] text-slate-400 mt-2"><span class="text-emerald-600">■</span> Ingresos <span class="text-rose-600 ml-2">■</span> Gastos</p>
      ${meses.slice().reverse().filter(m => m.in || m.out).map(m => `<div class="flex justify-between text-[11px] py-1 border-t border-slate-100"><span class="font-bold text-slate-600">${m.nombre}</span><span class="text-emerald-600">${S(m.in)}</span><span class="text-rose-600">${S(m.out)}</span></div>`).join('')}`)
    + tarjeta('Qué subió y qué bajó', cambios.slice(0, 8).map(x => `
        <div class="flex justify-between gap-3 py-2 border-b border-slate-100 last:border-0">
          <div><p class="text-xs font-bold text-slate-800">${esc(x.c)}</p><p class="text-[10px] text-slate-400">${S(x.antes)} → ${S(x.ahora)}</p></div>
          <p class="text-xs font-bold whitespace-nowrap ${x.dif > 0 ? 'text-rose-600' : 'text-emerald-600'}">${x.dif > 0 ? '▲' : '▼'} ${S(Math.abs(x.dif))}</p></div>`).join('')
        || '<p class="text-xs text-slate-400">Sin datos para comparar.</p>');

  const sel = vista.querySelector('#analisisPersona');
  sel.value = analisisPersona;
  sel.onchange = () => { analisisPersona = sel.value; renderAnalisis(); };
}

window.pagarTarjetaPendiente = async function(id, sugerido) {
  const t = cacheDatos.tarjetas.find(x => Number(x.id) === id);
  if (!t) return;
  const monto = await confirmar(`Pagar ${t.nombre}`, 'Se registrará un pago de hoy. Ajusta el monto según tu estado de cuenta.', 'Registrar pago', false, sugerido);
  if (monto === null) return;
  if (!(monto > 0)) { toast('Ingresa un monto válido', false); return; }
  const { error } = await supabase.from('gastos').insert([{
    fecha: iso(new Date()), categoria: t.nombre, monto, descripcion: `Abono / Pago a ${t.nombre}`,
    responsable: usuarioActual, metodo_pago: 'Pago Tarjeta', tarjeta_id: t.id
  }]);
  toast(error ? 'No se pudo registrar' : 'Pago registrado', !error);
  cargarDashboard();
};

/* Paga una cuota: lo que no cubre el fondo sale del saldo */
window.pagarCuotaPendiente = async function(tabla, id, nombre, monto, fondo) {
  const resto = Math.round((monto - fondo) * 100) / 100;
  const detalle = resto > 0
    ? `Se registrará un gasto de ${S(resto)}${fondo > 0 ? ` y el fondo cubrirá ${S(fondo)}` : ''}.`
    : 'El fondo cubre toda la cuota.';
  if (!await confirmar(`Pagar ${nombre}`, detalle, 'Pagar')) return;

  const actual = await supabase.from(tabla).select('pagado').eq('id', id);
  if (actual.error || !actual.data?.length) { toast('No se pudo verificar la cuota', false); return; }
  if (['fondo', 'pagado', 'si', 'sí', 'true', '1'].includes(String(actual.data[0].pagado || '').toLowerCase().trim())) {
    toast('Esa cuota ya estaba pagada', false); cargarDashboard(); return;
  }
  if (resto > 0) {
    const { error } = await supabase.from('gastos').insert([{
      fecha: iso(new Date()), categoria: nombre, monto: resto, descripcion: 'Pago de cuota',
      responsable: usuarioActual, metodo_pago: 'Efectivo/Débito'
    }]);
    if (error) { toast('No se pudo registrar el pago', false); return; }
  }
  // La cuota consume del fondo, donde acaba de entrar el gasto
  const { data, error } = await supabase.from(tabla).update({ pagado: 'Fondo' }).eq('id', id).select();
  toast(error || !data?.length ? 'El dinero quedó en el fondo; vuelve a pulsar Pagar' : 'Cuota pagada', !error && !!data?.length);
  cargarDashboard();
};

window.pagarGastoFijo = async function(id, periodo) {
  const f = cacheDatos.fijos.find(x => x.id === id);
  if (!f) return;
  const monto = await confirmar(`Pagar ${etiquetaFijo(f)}`, 'Se registrará como gasto de hoy, en efectivo o débito. Puedes ajustar el monto.', 'Registrar pago', false, f.monto);
  if (monto === null) return;
  if (!(monto > 0)) { toast('Ingresa un monto válido', false); return; }
  const { error } = await supabase.from('gastos').insert([{
    fecha: iso(new Date()), categoria: f.categoria, monto, descripcion: f.nombre !== f.categoria ? f.nombre : 'Gasto fijo',
    responsable: usuarioActual, metodo_pago: 'Efectivo/Débito', gasto_fijo_id: f.id, periodo
  }]);
  if (error) toast(error.code === '23505' ? 'Ese pago ya estaba registrado' : 'No se pudo registrar', false);
  else toast('Pago registrado', true);
  cargarDashboard();
};

/* Administración de gastos fijos en Ajustes */
function renderGastosFijos() {
  const vista = document.getElementById('viewPagos');
  if (!vista) return;
  let caja = document.getElementById('cajaFijos');
  if (!caja) {
    caja = document.createElement('div');
    caja.id = 'cajaFijos';
    caja.className = 'bg-white rounded-3xl border border-slate-200/80 shadow-sm p-4 mt-4';
    const campo = 'border border-slate-200 rounded-xl px-3 py-2.5 text-sm w-full bg-white';
    caja.innerHTML = `<h3 class="text-sm font-bold text-slate-800 mb-3">Gastos fijos mensuales</h3>
      <form id="formFijo" class="grid grid-cols-2 gap-2">
        <label class="text-xs text-slate-500">Categoría<select name="categoria" required class="${campo} mt-1"></select></label>
        <label class="text-xs text-slate-500">Monto S/<input name="monto" type="number" step="0.01" min="0.01" required class="${campo} mt-1"></label>
        <label class="col-span-2 text-xs text-slate-500">Próximo pago<input name="desde" type="date" required class="${campo} mt-1"></label>
        <label class="col-span-2 text-xs text-slate-500">Nota (opcional)<input name="nombre" maxlength="30" placeholder="Ej. Trabajo" class="${campo} mt-1"></label>
        <button id="guardarFijo" class="col-span-2 bg-slate-900 text-white text-sm font-bold py-3 rounded-xl">Agregar gasto fijo</button>
        <button type="button" id="cancelarFijo" class="hidden col-span-2 text-xs font-bold text-slate-500 py-2">Cancelar edición</button>
      </form>
      <div id="listaFijos" class="mt-3"></div>`;
    vista.appendChild(caja);
    caja.querySelector('#cancelarFijo').onclick = terminarEdicionFijo;
    caja.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      const form = e.target, boton = form.querySelector('#guardarFijo');
      boton.disabled = true;
      const datos = Object.fromEntries(new FormData(form));
      datos.nombre = datos.nombre.trim() || datos.categoria;
      const id = Number(form.dataset.id);
      const tabla = supabase.from('gastos_fijos');
      const { error } = await (id ? tabla.update(datos).eq('id', id) : tabla.insert([datos]));
      boton.disabled = false;
      if (error) { toast('No se pudo guardar', false); return; }
      terminarEdicionFijo();
      toast(id ? 'Gasto fijo actualizado' : 'Gasto fijo agregado', true);
      cargarDashboard();
    };
  }

  const sel = caja.querySelector('select'), elegida = sel.value;
  const categorias = cacheDatos.configuracion.filter(c => c.tipo === 'Gasto').map(c => c.categoria);
  sel.innerHTML = '';
  categorias.forEach(c => sel.add(new Option(c, c)));
  if (elegida) { asegurarOpcion(sel, elegida, elegida); sel.value = elegida; }

  caja.querySelector('#listaFijos').innerHTML = (cacheDatos.fijos || []).map(f => `
    <div class="flex justify-between items-center gap-3 py-2 border-t border-slate-100">
      <div><p class="text-xs font-bold text-slate-800">${esc(etiquetaFijo(f))} · ${S(f.monto)}</p>
      <p class="text-[10px] text-slate-400">Día ${Number(f.desde.slice(8, 10))} de cada mes</p></div>
      <div class="flex gap-1">
        <button type="button" onclick="window.editarGastoFijo(${Number(f.id)})" class="text-[11px] font-bold text-slate-600 bg-slate-100 rounded-lg px-3 py-2">Editar</button>
        <button type="button" onclick="window.eliminarGastoFijo(${Number(f.id)})" class="text-[11px] font-bold text-rose-600 px-2 py-2">Quitar</button>
      </div>
    </div>`).join('');
}

/* "Celulares · Trabajo" cuando el gasto fijo tiene nota */
function etiquetaFijo(f) {
  return f.nombre && f.nombre !== f.categoria ? `${f.categoria} · ${f.nombre}` : f.categoria;
}

function terminarEdicionFijo() {
  const form = document.getElementById('formFijo');
  form.reset();
  delete form.dataset.id;
  document.getElementById('guardarFijo').textContent = 'Agregar gasto fijo';
  document.getElementById('cancelarFijo').classList.add('hidden');
}

window.editarGastoFijo = function(id) {
  const f = cacheDatos.fijos.find(x => x.id === id);
  if (!f) return;
  const form = document.getElementById('formFijo');
  form.dataset.id = id;
  asegurarOpcion(form.elements.categoria, f.categoria, f.categoria);
  form.elements.categoria.value = f.categoria;
  form.elements.monto.value = f.monto;
  form.elements.nombre.value = f.nombre !== f.categoria ? f.nombre : '';
  form.elements.desde.value = f.desde;
  document.getElementById('guardarFijo').textContent = 'Guardar cambios';
  document.getElementById('cancelarFijo').classList.remove('hidden');
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
};

window.eliminarGastoFijo = async function(id) {
  if (!await confirmar('Quitar gasto fijo', 'Los pagos ya registrados se conservan.', 'Quitar', true)) return;
  const { error } = await supabase.from('gastos_fijos').delete().eq('id', id);
  if (error) toast('No se pudo quitar', false);
  else if (Number(document.getElementById('formFijo').dataset.id) === id) terminarEdicionFijo();
  cargarDashboard();
};

function renderFondos() {
  const dashView = document.getElementById('viewDash');
  if(!dashView) return;

  let contenedor = document.getElementById('panelFondosCreditos');
  if (!contenedor) {
      contenedor = document.createElement('div');
      contenedor.id = 'panelFondosCreditos';
      contenedor.className = 'mb-4 w-full';
      const header = document.getElementById('headerDashUsuario');
      if(header && header.parentNode === dashView && header.nextSibling) {
          dashView.insertBefore(contenedor, header.nextSibling);
      } else {
          dashView.appendChild(contenedor);
      }
  }

  const hoyIso = iso(new Date());
  const configCreditos = [
      { titulo: 'BCP Crédito', clave: 'bcp', nombreCat: 'bcp crédito' },
      { titulo: 'BBVA Crédito', clave: 'bbva_credito', nombreCat: 'bbva crédito' }
  ];

  let html = '<h3 class="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2.5 px-1 mt-4">Resumen de Préstamos y Alertas</h3><div class="grid grid-cols-1 sm:grid-cols-2 gap-3">';

  configCreditos.forEach(cred => {
      const datosObj = cacheDatos[cred.clave] || {tabla:'', data:[]};
      const cuotas = datosObj.data || [];
      const tablaBd = datosObj.tabla;
      
      let fondoTotal = 0;
      cacheDatos.gastos.forEach(g => {
          const catGasto = String(g.categoria || '').toLowerCase().trim();
          const catBuscada = cred.nombreCat.toLowerCase().trim();
          if (catGasto === catBuscada) {
              fondoTotal += (Number(g.monto) || 0);
          }
      });

      let fondoUsado = 0;
      let cuotasPendientes = [];
      
      cuotas.forEach(c => {
          const pag = String(c.pagado || c.estado || '').toLowerCase().trim();
          const montoCuota = Number(c.monto || c.cuota || 0);
          if (pag === 'fondo') {
              fondoUsado += montoCuota; 
          } else if (pag !== 'pagado' && pag !== 'si' && pag !== 'sí' && pag !== 'true' && pag !== '1' && c.pagado !== true) {
              cuotasPendientes.push(c);
          }
      });

      let fondoDisponible = Math.max(0, fondoTotal - fondoUsado);

      cuotasPendientes.sort((a, b) => {
          const fA = a.proximo_vencimiento || a.vencimiento || a.fecha || '9999-12-31';
          const fB = b.proximo_vencimiento || b.vencimiento || b.fecha || '9999-12-31';
          return fA > fB ? 1 : -1;
      });

      const prox = cuotasPendientes[0];
      const montoProxVal = prox ? Number(prox.monto || prox.cuota || 0) : 0;
      const rawFecha = prox ? String(prox.proximo_vencimiento || prox.vencimiento || prox.fecha || '') : '';
      
      let badgeAlerta = '';
      if (rawFecha) {
          const diffDias = Math.round((new Date(rawFecha.substring(0, 10) + 'T00:00:00') - new Date(hoyIso + 'T00:00:00')) / 86400000);
          if (diffDias < 0) {
              badgeAlerta = `<span class="text-[9px] font-bold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-md animate-pulse">¡Vencido!</span>`;
          } else if (diffDias <= 3) {
              badgeAlerta = `<span class="text-[9px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-md animate-pulse">${diffDias === 0 ? 'Vence hoy' : `Vence en ${diffDias}d`}</span>`;
          }
      }

      const porc = (montoProxVal > 0) ? Math.min(100, (fondoDisponible / montoProxVal) * 100) : 100;
      const color = porc >= 100 ? 'bg-emerald-500' : 'bg-sky-500';

      html += `
        <div class="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-sm">
          <div class="flex justify-between items-center mb-2">
            <span class="text-xs font-bold text-slate-800">${esc(cred.titulo)}</span>
            <div class="flex items-center gap-1">
              ${badgeAlerta}
              <span class="text-[10px] font-bold text-sky-600 bg-sky-50 px-2 py-0.5 rounded-md border border-sky-100">${S(fondoDisponible)}</span>
            </div>
          </div>
          ${prox ? `
            <div class="flex justify-between items-end text-[11px] mb-1">
              <span class="text-[10px] text-slate-500 font-medium">Vence: ${rawFecha.substring(0, 10)}</span>
              <span class="font-bold text-slate-900">${S(montoProxVal)}</span>
            </div>
            <div class="w-full bg-slate-100 rounded-full h-1"><div class="${color} h-1 rounded-full transition-all" style="width:${porc}%"></div></div>
          ${tablaBd && rawFecha.substring(0, 10) <= hoyIso && montoProxVal > 0 && fondoDisponible >= montoProxVal
              ? `<button type="button" onclick="window.pagarCuotaConFondo('${tablaBd}', ${prox.id}, ${montoProxVal})" class="mt-2 w-full bg-emerald-600 active:scale-95 text-white text-[11px] font-bold py-2 rounded-xl">Marcar pagada con el fondo</button>` : ''}
          ` : `<div class="mt-2 text-center py-1 bg-emerald-50 rounded-lg border border-emerald-100"><p class="text-[10px] text-emerald-600 font-bold"><i class="fa-solid fa-check-circle mr-1"></i>Cuotas al día</p></div>`}
        </div>`;
  });

  html += '</div>';
  contenedor.innerHTML = html;
}

/* Ventana de confirmación con el diseño de la app */
function confirmar(titulo, mensaje, textoAceptar, peligro = false, monto = null) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'm-auto w-[88%] max-w-sm rounded-3xl p-5 shadow-2xl backdrop:bg-slate-900/60';
    d.innerHTML = `
      <h3 class="text-base font-bold text-slate-900"></h3>
      <p class="text-sm text-slate-500 mt-2"></p>
      <input type="number" step="0.01" min="0.01" class="hidden w-full mt-3 border border-slate-200 rounded-xl px-3 py-2.5 text-base font-bold">
      <form method="dialog" class="grid grid-cols-2 gap-3 mt-5">
        <button value="no" class="py-3 rounded-xl bg-slate-100 text-slate-600 text-sm font-bold">Cancelar</button>
        <button value="si" class="py-3 rounded-xl text-white text-sm font-bold ${peligro ? 'bg-rose-600' : 'bg-emerald-600'}"></button>
      </form>`;
    d.querySelector('h3').textContent = titulo;
    d.querySelector('p').textContent = mensaje;
    d.querySelector('[value="si"]').textContent = textoAceptar;
    const campo = d.querySelector('input');
    if (monto !== null) { campo.value = monto; campo.classList.remove('hidden'); }
    d.onclose = () => {
      d.remove();
      const si = d.returnValue === 'si';
      resolve(monto === null ? si : si ? Number(campo.value) : null);
    };
    document.body.appendChild(d);
    d.showModal();
  });
}

window.pagarCuotaConFondo = async function(tabla, id, monto) {
  if (!await confirmar('Pagar cuota', `¿Marcar la cuota de ${S(monto)} como pagada con el fondo?`, 'Sí, marcar')) return;
  const { data, error } = await supabase.from(tabla).update({ pagado: 'Fondo' }).eq('id', id).select();
  if (error || !data?.length) { toast('No se pudo marcar la cuota', false); return; }
  toast('Cuota marcada como pagada', true);
  cargarDashboard();
};

/* PESTAÑA CRÉDITOS: SUMA CONSOLIDADA + TARJETAS DE CRÉDITO + PRÉSTAMOS EN CUOTAS */
window.cargarModuloCreditosDetallado = async function() {
  const contenedor = document.getElementById('viewDeudas');
  if(!contenedor) return;

  const configCreditos = [
      { titulo: 'BCP Crédito', clave: 'bcp', nombreCat: 'bcp crédito' },
      { titulo: 'BBVA Crédito', clave: 'bbva_credito', nombreCat: 'bbva crédito' }
  ];

  // 1. Sumar deuda pendiente de préstamos en cuotas
  let globalCapPen = 0, globalIntPen = 0, globalSegPen = 0, globalPrestamosPen = 0;

  configCreditos.forEach(cred => {
      let cuotas = [...((cacheDatos[cred.clave] || {}).data || [])];
      cuotas.forEach(c => {
          const pag = String(c.pagado || c.estado || '').toLowerCase().trim();
          const esPagado = pag === 'pagado' || pag === 'si' || pag === 'sí' || pag === 'true' || pag === '1' || c.pagado === true || pag === 'fondo';
          if (!esPagado) {
              globalCapPen += Number(c.capital || c.amortizacion || 0);
              globalIntPen += Number(c.interes || 0);
              globalSegPen += Number(c.seguro_desgravamen || c.seguro || 0);
              globalPrestamosPen += Number(c.monto || c.cuota || 0);
          }
      });
  });

  // 2. Sumar saldos de todas las tarjetas de crédito activas
  const tarjetas = calcularEstadoTarjetas();
  let totalLineaTc = 0;
  let totalConsumidoTc = 0;
  let totalDisponibleTc = 0;

  tarjetas.forEach(t => {
    totalLineaTc += t.linea;
    totalConsumidoTc += t.consumido;
    totalDisponibleTc += t.disponible;
  });

  // 3. Suma total consolidada (Préstamos + Tarjetas de Crédito)
  const deudaTotalConsolidada = globalPrestamosPen + totalConsumidoTc;

  let html = `<div class="space-y-5">`;

  // TARJETA PRINCIPAL DE RESUMEN CONSOLIDADO
  html += `
  <div class="bg-slate-900 rounded-3xl p-5 text-white shadow-xl shadow-slate-900/20 relative overflow-hidden animate-fade-in">
      <div class="absolute -right-12 -top-12 w-40 h-40 bg-indigo-500/15 rounded-full blur-2xl pointer-events-none"></div>
      <div class="relative z-10">
          <div class="flex flex-wrap justify-between items-start gap-2 mb-3">
            <div>
              <p class="text-[10px] font-bold text-sky-400 uppercase tracking-wider mb-1">Deuda Total Consolidada</p>
              <h2 class="text-3xl font-black text-white">${S(deudaTotalConsolidada)}</h2>
            </div>
            <div class="flex gap-2 text-[10px]">
              <div class="bg-slate-800/90 border border-slate-700/70 px-3 py-2 rounded-2xl">
                <span class="block text-slate-400">Préstamos</span>
                <span class="font-extrabold text-white text-xs">${S(globalPrestamosPen)}</span>
              </div>
              <div class="bg-indigo-950/90 border border-indigo-500/30 px-3 py-2 rounded-2xl">
                <span class="block text-indigo-300">Tarjetas</span>
                <span class="font-extrabold text-indigo-100 text-xs">${S(totalConsumidoTc)}</span>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-[10px]">
              <div class="bg-slate-800/70 p-3 rounded-2xl border border-slate-700/50">
                <p class="text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-2">Desglose Préstamos Pendientes</p>
                <div class="grid grid-cols-3 gap-2">
                  <div><span class="block text-slate-400 mb-0.5">Capital</span><span class="font-bold text-slate-100">${S(globalCapPen)}</span></div>
                  <div><span class="block text-slate-400 mb-0.5">Interés</span><span class="font-bold text-slate-100">${S(globalIntPen)}</span></div>
                  <div><span class="block text-slate-400 mb-0.5">Seguros</span><span class="font-bold text-slate-100">${S(globalSegPen)}</span></div>
                </div>
              </div>

              <div class="bg-indigo-950/50 p-3 rounded-2xl border border-indigo-500/20">
                <p class="text-[9px] font-bold uppercase tracking-wider text-indigo-300 mb-2">Consolidado Tarjetas de Crédito (${tarjetas.length})</p>
                <div class="grid grid-cols-3 gap-2">
                  <div><span class="block text-indigo-300/80 mb-0.5">Consumido</span><span class="font-bold text-rose-300">${S(totalConsumidoTc)}</span></div>
                  <div><span class="block text-indigo-300/80 mb-0.5">Disponible</span><span class="font-bold text-emerald-300">${S(totalDisponibleTc)}</span></div>
                  <div><span class="block text-indigo-300/80 mb-0.5">Línea Total</span><span class="font-bold text-white">${S(totalLineaTc)}</span></div>
                </div>
              </div>
          </div>
      </div>
  </div>`;

  // SECCIÓN DE TARJETAS DE CRÉDITO REGISTRADAS
  html += `
  <div class="space-y-3">
    <div class="flex justify-between items-center px-1">
      <h3 class="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
        <i class="fa-solid fa-credit-card text-indigo-500"></i> Tarjetas de Crédito Activas
      </h3>
      <button onclick="window.mostrarVista('config')" class="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-xl transition-colors flex items-center gap-1">
        <i class="fa-solid fa-plus"></i> Agregar / Editar Tarjetas
      </button>
    </div>
  `;

  if (tarjetas.length === 0) {
    html += `
    <div class="bg-white rounded-3xl border border-dashed border-slate-300 p-6 text-center">
      <div class="w-10 h-10 bg-indigo-50 text-indigo-500 rounded-2xl flex items-center justify-center mx-auto mb-2">
        <i class="fa-solid fa-credit-card"></i>
      </div>
      <p class="text-xs font-bold text-slate-700">No tienes tarjetas de crédito agregadas</p>
      <p class="text-[11px] text-slate-400 mt-1 mb-3">Agrega tus tarjetas en Ajustes para ver aquí su consumo, cupo disponible y sumarlas a tu deuda total.</p>
      <button onclick="window.mostrarVista('config')" class="bg-indigo-600 text-white text-xs font-bold px-4 py-2 rounded-xl shadow-sm">Configurar Tarjetas</button>
    </div>`;
  } else {
    tarjetas.forEach(t => {
      const barraColor = t.porcUso >= 85 ? 'bg-rose-500' : (t.porcUso >= 60 ? 'bg-amber-500' : 'bg-indigo-600');
      const dispClass = t.disponible < 0 ? 'text-rose-600' : 'text-emerald-600';

      let movsTcHtml = '';
      if (t.consumoInicial > 0) {
        movsTcHtml += `
          <div class="bg-amber-50/70 p-2.5 rounded-xl border border-amber-200/70 text-[11px] flex justify-between items-center">
            <div>
              <span class="font-bold text-amber-900">Saldo / Consumo Inicial Configurado</span>
              <span class="block text-[9px] text-amber-700">Base registrada al crear la tarjeta</span>
            </div>
            <span class="font-bold text-amber-900">${S(t.consumoInicial)}</span>
          </div>
        `;
      }

      t.movimientosTarjeta.forEach(m => {
        const esPago = m.tipo_tc === 'pago';
        movsTcHtml += `
          <div class="bg-white p-2.5 rounded-xl border border-slate-200/60 text-[11px] flex justify-between items-center gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="text-[9px] font-bold px-1.5 py-0.5 rounded ${esPago ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-indigo-50 text-indigo-700 border border-indigo-200'}">
                  ${esPago ? 'Abono / Pago' : 'Consumo'}
                </span>
                <span class="font-bold text-slate-800 truncate">${esc(m.categoria)}</span>
              </div>
              <p class="text-[9px] text-slate-400 truncate mt-0.5">${esc(m.fecha)} · ${esc(m.responsable || 'Jhonathan')} ${m.descripcion ? '· ' + esc(m.descripcion) : ''}</p>
            </div>
            <div class="flex items-center gap-2 flex-shrink-0">
              <span class="font-bold ${esPago ? 'text-emerald-600' : 'text-slate-800'}">${esPago ? '−' : '+'}${S(m.monto)}</span>
              <button onclick="window.editarMov(${m.id}, 'Gasto')" class="bg-slate-100 hover:bg-sky-50 hover:text-sky-600 text-slate-600 px-2 py-1 rounded-lg text-[9px] font-bold border border-slate-200">
                <i class="fa-solid fa-pen"></i>
              </button>
            </div>
          </div>
        `;
      });

      const totalMovsCount = t.movimientosTarjeta.length + (t.consumoInicial > 0 ? 1 : 0);

      html += `
        <div class="bg-white rounded-3xl border border-indigo-200/80 p-4 shadow-sm space-y-3">
          <div class="flex justify-between items-start">
            <div>
              <h3 class="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                <span class="w-7 h-7 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center text-xs"><i class="fa-solid fa-credit-card"></i></span>
                ${esc(t.nombre)}
              </h3>
              <p class="text-[10px] text-slate-400 mt-0.5 ml-9">Corte: día ${t.dia_corte || '—'} · Pago: día ${t.dia_pago || '—'}</p>
            </div>
            <span class="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-full">${t.porcUso}% utilizado</span>
          </div>

          <div class="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
            <div class="${barraColor} h-2 rounded-full transition-all" style="width:${t.porcUso}%"></div>
          </div>

          <div class="grid grid-cols-3 gap-2 text-[11px]">
            <div class="bg-rose-50/60 p-2.5 rounded-2xl border border-rose-100">
              <span class="block text-[9px] font-bold uppercase text-rose-700 mb-0.5">Deuda / Consumido</span>
              <span class="font-black text-rose-700 text-xs sm:text-sm">${S(t.consumido)}</span>
            </div>
            <div class="bg-emerald-50/60 p-2.5 rounded-2xl border border-emerald-100">
              <span class="block text-[9px] font-bold uppercase text-emerald-700 mb-0.5">Cupo Disponible</span>
              <span class="font-black ${dispClass} text-xs sm:text-sm">${S(t.disponible)}</span>
            </div>
            <div class="bg-slate-50 p-2.5 rounded-2xl border border-slate-200/70">
              <span class="block text-[9px] font-bold uppercase text-slate-500 mb-0.5">Línea Total</span>
              <span class="font-black text-slate-800 text-xs sm:text-sm">${S(t.linea)}</span>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <button onclick="window.registrarGastoConTarjeta(${t.id})" class="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold py-2.5 px-3 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm">
              <i class="fa-solid fa-plus"></i> Registrar Gasto TC
            </button>
            <button onclick="window.abrirModalPagoTarjeta(${t.id})" class="bg-emerald-50 hover:bg-emerald-100 active:scale-95 text-emerald-700 font-bold py-2.5 px-3 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 border border-emerald-200">
              <i class="fa-solid fa-money-bill-transfer"></i> Pagar Tarjeta
            </button>
          </div>

          <details class="group rounded-2xl bg-slate-50 p-2.5 border border-slate-200/60">
            <summary class="flex justify-between items-center text-xs font-bold text-slate-700 cursor-pointer select-none">
              <span>Movimientos de esta tarjeta (${totalMovsCount})</span>
              <i class="fa-solid fa-chevron-down text-[10px] group-open:rotate-180 transition-transform"></i>
            </summary>
            <div class="mt-2.5 space-y-1.5 max-h-64 overflow-y-auto scroll-fino pr-1">
              ${movsTcHtml || '<p class="text-[10px] text-slate-400 text-center py-2">Aún no hay consumos ni pagos registrados en esta tarjeta.</p>'}
            </div>
          </details>
        </div>
      `;
    });
  }

  html += `</div>`;

  // SECCIÓN DE PRÉSTAMOS EN CUOTAS (BCP CRÉDITO Y BBVA CRÉDITO)
  html += `
  <div class="space-y-3">
    <h3 class="text-xs font-bold text-slate-500 uppercase tracking-wider px-1 flex items-center gap-1.5">
      <i class="fa-solid fa-building-columns text-sky-500"></i> Préstamos en Cuotas
    </h3>
  `;

  configCreditos.forEach(cred => {
      let cuotas = [...((cacheDatos[cred.clave] || {}).data || [])];
      cuotas.sort((a, b) => String(a.proximo_vencimiento||a.fecha||'9999').localeCompare(String(b.proximo_vencimiento||b.fecha||'9999')));

      let totalCuotas = cuotas.length, pagadasCount = 0;
      let capPag = 0, intPag = 0, segPag = 0;
      let capPen = 0, intPen = 0, segPen = 0;

      cuotas.forEach(c => {
          const pag = String(c.pagado || c.estado || '').toLowerCase().trim();
          const esPagado = pag === 'pagado' || pag === 'si' || pag === 'sí' || pag === 'true' || pag === '1' || c.pagado === true || pag === 'fondo';
          const cap = Number(c.capital || c.amortizacion || 0);
          const inte = Number(c.interes || 0);
          const segu = Number(c.seguro_desgravamen || c.seguro || 0);

          if (esPagado) { pagadasCount++; capPag += cap; intPag += inte; segPag += segu; }
          else { capPen += cap; intPen += inte; segPen += segu; }
      });

      const porcAvance = totalCuotas > 0 ? (pagadasCount / totalCuotas) * 100 : 0;

      html += `
        <div class="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-sm space-y-3">
          <div class="flex justify-between items-center">
            <h3 class="text-sm font-bold text-slate-800">${esc(cred.titulo)}</h3>
            <span class="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-1 rounded-full">${pagadasCount}/${totalCuotas} cuotas</span>
          </div>
          <div class="w-full bg-slate-100 rounded-full h-1.5">
            <div class="bg-emerald-500 h-1.5 rounded-full transition-all" style="width:${porcAvance}%"></div>
          </div>
          <div class="grid grid-cols-2 gap-2 text-[11px]">
            <div class="bg-emerald-50/60 p-2.5 rounded-2xl border border-emerald-100">
              <span class="block font-bold text-emerald-800 mb-1">Pagado</span>
              <div class="text-slate-600 space-y-0.5">
                <div class="flex justify-between"><span>Cap:</span><span class="font-semibold">${S(capPag)}</span></div>
                <div class="flex justify-between"><span>Int:</span><span class="font-semibold">${S(intPag)}</span></div>
                <div class="flex justify-between"><span>Seg:</span><span class="font-semibold">${S(segPag)}</span></div>
              </div>
            </div>
            <div class="bg-slate-50 p-2.5 rounded-2xl border border-slate-200/60">
              <span class="block font-bold text-slate-800 mb-1">Pendiente</span>
              <div class="text-slate-600 space-y-0.5">
                <div class="flex justify-between"><span>Cap:</span><span class="font-semibold">${S(capPen)}</span></div>
                <div class="flex justify-between"><span>Int:</span><span class="font-semibold">${S(intPen)}</span></div>
                <div class="flex justify-between"><span>Seg:</span><span class="font-semibold">${S(segPen)}</span></div>
              </div>
            </div>
          </div>
          <details class="group rounded-xl bg-slate-50 p-2">
            <summary class="flex justify-between items-center text-xs font-bold text-slate-700 cursor-pointer">
              <span>Cronograma (${totalCuotas})</span>
              <i class="fa-solid fa-chevron-down text-[10px] group-open:rotate-180 transition-transform"></i>
            </summary>
            <div class="mt-2 space-y-1.5 max-h-64 overflow-y-auto pr-1">`;

      cuotas.forEach((c, idx) => {
          const pag = String(c.pagado || c.estado || '').toLowerCase().trim();
          const esPagado = pag === 'pagado' || pag === 'si' || pag === 'sí' || pag === 'true' || pag === '1' || c.pagado === true || pag === 'fondo';
          const montoCuota = Number(c.monto || c.cuota || 0);
          const fechaCuota = String(c.proximo_vencimiento || c.vencimiento || c.fecha || '');
          const cap = Number(c.capital || c.amortizacion || 0);
          const inte = Number(c.interes || 0);
          const segu = Number(c.seguro_desgravamen || c.seguro || 0);

          html += `
            <div class="bg-white p-2.5 rounded-xl border border-slate-200/60 text-[11px] mb-1.5 last:mb-0">
              <div class="flex justify-between items-center mb-2">
                <div>
                  <span class="font-bold text-slate-800">#${idx + 1}</span>
                  <span class="text-slate-400 text-[10px] ml-1.5">${fechaCuota.substring(0, 10)}</span>
                </div>
                <div class="text-right flex items-center gap-1.5">
                  <span class="font-bold text-slate-800">${S(montoCuota)}</span>
                  <span class="text-[9px] font-bold px-1.5 py-0.5 rounded-md ${esPagado ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' : 'bg-amber-50 text-amber-600 border border-amber-100'}">${esPagado ? 'Pagado' : 'Pendiente'}</span>
                </div>
              </div>
              <div class="flex justify-between text-[9px] text-slate-500 bg-slate-50 px-2 py-1.5 rounded-lg border border-slate-100">
                  <span>Cap: <b class="text-slate-700">${S(cap)}</b></span>
                  <span>Int: <b class="text-slate-700">${S(inte)}</b></span>
                  <span>Seg: <b class="text-slate-700">${S(segu)}</b></span>
              </div>
            </div>`;
      });

      html += `</div></details></div>`;
  });

  html += `</div></div>`;
  contenedor.innerHTML = html;
}

window.enviarGasto = async function(e) {
  if(e) e.preventDefault();
  const btn = document.getElementById('btnGuardarGasto');
  if(btn) { btn.innerText = 'Registrando...'; btn.disabled = true; }

  try {
    const monto = parseFloat(document.getElementById('montoGasto')?.value || 0);
    if(monto <= 0) throw new Error("Monto inválido");

    const metodoPago = document.getElementById('metodoPagoGasto')?.value || 'Efectivo/Débito';
    const tarjetaIdVal = document.getElementById('tarjetaGasto')?.value;

    if (metodoPago === 'Tarjeta de Crédito' && !tarjetaIdVal) {
      throw new Error("Selecciona una tarjeta de crédito");
    }

    const payload = {
      fecha: document.getElementById('fechaGasto')?.value || iso(new Date()),
      categoria: document.getElementById('categoriaGasto')?.value || 'Gasto',
      monto: monto,
      responsable: usuarioActual || 'Jhonathan',
      descripcion: document.getElementById('descripcionGasto')?.value || '',
      metodo_pago: metodoPago,
      tarjeta_id: metodoPago === 'Tarjeta de Crédito' ? Number(tarjetaIdVal) : null
    };

    const { error } = await supabase.from('gastos').insert([payload]);
    if (error) throw error;
    
    if(btn) { btn.innerText = 'Guardar Salida'; btn.disabled = false; }
    document.getElementById('formGasto')?.reset();
    window.seleccionarMetodoPago('Efectivo/Débito');
    toast(metodoPago === 'Tarjeta de Crédito' ? 'Gasto debitado de tu tarjeta de crédito' : 'Gasto guardado con éxito', true);
    window.mostrarVista('dash');
    cargarDashboard();
  } catch(err) {
    if(btn) { btn.innerText = 'Guardar Salida'; btn.disabled = false; }
    toast(err.message, false);
  }
}

/* MODAL Y ENVÍO DE PAGO DE TARJETA DE CRÉDITO */
window.abrirModalPagoTarjeta = function(tarjetaId) {
  const tarjetas = calcularEstadoTarjetas();
  const card = tarjetas.find(t => String(t.id) === String(tarjetaId));
  if (!card) return;

  document.getElementById('pagoTcTarjetaId').value = card.id;
  document.getElementById('pagoTcTitulo').innerText = `Pagar ${card.nombre}`;
  document.getElementById('pagoTcDeudaActual').innerText = S(card.consumido);
  document.getElementById('pagoTcDeudaActual').dataset.valor = card.consumido;
  document.getElementById('pagoTcMonto').value = card.consumido > 0 ? card.consumido.toFixed(2) : '';
  document.getElementById('pagoTcFecha').value = iso(new Date());
  if (usuarioActual) document.getElementById('pagoTcResponsable').value = usuarioActual;

  const modal = document.getElementById('modalPagoTarjeta');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
};

window.cerrarModalPagoTarjeta = function() {
  const modal = document.getElementById('modalPagoTarjeta');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
};

window.rellenarDeudaTotalTc = function() {
  const deuda = parseFloat(document.getElementById('pagoTcDeudaActual')?.dataset.valor || 0);
  if (deuda > 0) document.getElementById('pagoTcMonto').value = deuda.toFixed(2);
};

window.enviarPagoTarjeta = async function(e) {
  if (e) e.preventDefault();
  const btn = document.getElementById('btnGuardarPagoTc');
  if (btn) { btn.innerText = 'Procesando...'; btn.disabled = true; }

  try {
    const tarjetaId = Number(document.getElementById('pagoTcTarjetaId').value);
    const monto = parseFloat(document.getElementById('pagoTcMonto').value || 0);
    if (monto <= 0) throw new Error('Ingresa un monto mayor a 0');

    const card = (cacheDatos.tarjetas || []).find(t => String(t.id) === String(tarjetaId));
    const nombreTarjeta = card ? card.nombre : 'Tarjeta de Crédito';

    const payload = {
      fecha: document.getElementById('pagoTcFecha').value || iso(new Date()),
      categoria: nombreTarjeta,
      monto: monto,
      responsable: usuarioActual || 'Jhonathan',
      descripcion: `Abono / Pago a ${nombreTarjeta}`,
      metodo_pago: 'Pago Tarjeta',
      tarjeta_id: tarjetaId
    };

    const { error } = await supabase.from('gastos').insert([payload]);
    if (error) throw error;

    toast(`Pago de ${S(monto)} registrado y cupo restaurado`, true);
    window.cerrarModalPagoTarjeta();
    cargarDashboard();
  } catch (err) {
    toast('Error al pagar tarjeta: ' + err.message, false);
  } finally {
    if (btn) { btn.innerText = 'Confirmar Pago de Tarjeta'; btn.disabled = false; }
  }
};

window.enviarIngreso = async function(e) {
  if(e) e.preventDefault();
  const btn = document.getElementById('btnGuardarIngreso');
  if(btn) { btn.innerText = 'Registrando...'; btn.disabled = true; }

  try {
    const monto = parseFloat(document.getElementById('montoIngreso')?.value || 0);
    if(monto <= 0) throw new Error("Monto inválido");

    const payload = {
      fecha: document.getElementById('fechaIngreso')?.value || iso(new Date()),
      categoria: document.getElementById('categoriaIngreso')?.value || 'Ingreso',
      monto: monto,
      responsable: usuarioActual || 'Jhonathan',
      comentario: document.getElementById('comentarioIngreso')?.value || ''
    };

    const { error } = await supabase.from('ingresos').insert([payload]);
    if (error) throw error;
    
    if(btn) { btn.innerText = 'Guardar Entrada'; btn.disabled = false; }
    document.getElementById('formIngreso')?.reset();
    toast('Ingreso guardado con éxito', true);
    window.mostrarVista('dash');
    cargarDashboard();
  } catch(err) {
    if(btn) { btn.innerText = 'Guardar Entrada'; btn.disabled = false; }
    toast(err.message, false);
  }
}

window.eliminarMov = async function(id, tipo) {
  if (!await confirmar('Eliminar registro', 'Se borrará de forma permanente.', 'Eliminar', true)) return;
  const tabla = tipo === 'Gasto' ? 'gastos' : 'ingresos';
  const { error } = await supabase.from(tabla).delete().eq('id', id);
  if (error) toast('Error al eliminar: ' + error.message, false);
  else { toast('Eliminado correctamente', true); cargarDashboard(); cerrarModalEdicion(); }
}

window.toggleEditMovTarjeta = function() {
  const metodo = document.getElementById('editMovMetodoPago')?.value || 'Efectivo/Débito';
  const divTc = document.getElementById('divEditMovTarjeta');
  if (divTc) {
    divTc.classList.toggle('hidden', metodo === 'Efectivo/Débito');
  }
};

function asegurarOpcion(select, valor, texto) {
  if (valor == null || valor === '') return;
  if (!Array.from(select.options).some(o => o.value === String(valor))) {
    select.add(new Option(texto, valor));
  }
}

window.editarMov = function(id, tipo) {
  const lista = tipo === 'Gasto' ? cacheDatos.gastos : cacheDatos.ingresos;
  const item = lista.find(x => x.id === id);
  if (!item) return;

  const getE = i => document.getElementById(i);
  if(getE('editMovId')) getE('editMovId').value = item.id;
  if(getE('editMovTipo')) getE('editMovTipo').value = tipo;
  if(getE('editMovMonto')) getE('editMovMonto').value = item.monto;
  if(getE('editMovFecha')) getE('editMovFecha').value = item.fecha ? String(item.fecha).substring(0, 10) : '';
  if(getE('editMovResponsable')) getE('editMovResponsable').value = item.responsable || 'Jhonathan';
  if(getE('editMovDetalle')) getE('editMovDetalle').value = item.descripcion || item.comentario || '';

  const divMetodo = getE('divEditMovMetodo');
  if (divMetodo) {
    divMetodo.classList.toggle('hidden', tipo !== 'Gasto');
    if (tipo === 'Gasto') {
      poblarSelectoresTarjetas();
      const selMet = getE('editMovMetodoPago');
      const selTc = getE('editMovTarjeta');
      if (selMet) selMet.value = item.metodo_pago || 'Efectivo/Débito';
      if (selTc && item.tarjeta_id) {
        const tc = cacheDatos.tarjetas.find(t => String(t.id) === String(item.tarjeta_id));
        asegurarOpcion(selTc, item.tarjeta_id, tc ? tc.nombre : 'Tarjeta');
        selTc.value = item.tarjeta_id;
      }
      window.toggleEditMovTarjeta();
    }
  }

  const selCat = getE('editMovCategoria');
  if(selCat) {
      selCat.innerHTML = getE(tipo === 'Gasto' ? 'categoriaGasto' : 'categoriaIngreso').innerHTML;
      asegurarOpcion(selCat, item.categoria, item.categoria);
      selCat.value = item.categoria;
  }

  let form = getE('formEdicionMov');
  let btnDel = getE('btnEliminarMov');
  if(form && !btnDel) {
      btnDel = document.createElement('button');
      btnDel.id = 'btnEliminarMov';
      btnDel.type = 'button';
      btnDel.className = 'w-full bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold py-3.5 rounded-xl mt-2 transition-all text-xs border border-rose-100 flex items-center justify-center gap-2';
      btnDel.innerHTML = '<i class="fa-solid fa-trash"></i> Eliminar Permanentemente';
      form.appendChild(btnDel);
  }
  if(btnDel) btnDel.onclick = () => window.eliminarMov(item.id, tipo);

  const modal = getE('modalEdicionMovimiento');
  if(modal) { modal.classList.remove('hidden'); modal.classList.add('flex'); }
}

window.cerrarModalEdicion = function() {
  const modal = document.getElementById('modalEdicionMovimiento');
  if(modal) { modal.classList.add('hidden'); modal.classList.remove('flex'); }
}

window.enviarEdicionMovimiento = async function(e) {
  if(e) e.preventDefault();
  try {
      const getE = i => document.getElementById(i);
      const id = getE('editMovId')?.value;
      const tipo = getE('editMovTipo')?.value || 'Gasto';
      const tabla = tipo === 'Gasto' ? 'gastos' : 'ingresos';

      const payload = {
        monto: parseFloat(getE('editMovMonto')?.value || 0),
        fecha: getE('editMovFecha')?.value,
        categoria: getE('editMovCategoria')?.value
      };

      if(getE('editMovResponsable')) payload.responsable = getE('editMovResponsable').value;
      
      const det = getE('editMovDetalle');
      if(det) {
          if (tipo === 'Gasto') payload.descripcion = det.value;
          else payload.comentario = det.value;
      }

      if (tipo === 'Gasto') {
        const metodo = getE('editMovMetodoPago')?.value || 'Efectivo/Débito';
        const tarjetaId = getE('editMovTarjeta')?.value;
        payload.metodo_pago = metodo;
        payload.tarjeta_id = (metodo !== 'Efectivo/Débito' && tarjetaId) ? Number(tarjetaId) : null;
      }

      const { error } = await supabase.from(tabla).update(payload).eq('id', id);
      if (error) throw error;
      
      toast('Actualizado correctamente', true);
      cerrarModalEdicion();
      cargarDashboard();
  } catch (err) {
      toast('Error al actualizar: ' + err.message, false);
  }
}

/* CONFIGURACIÓN: CATEGORÍAS + TARJETAS DE CRÉDITO + CONTRASEÑA */
function renderConfiguracion() {
  const cont = document.getElementById('contenedorGrupos');
  if(!cont) return;
  cont.innerHTML = '';

  const grupos = {};
  cacheDatos.configuracion.forEach(c => {
    const grp = c.grupo || 'General';
    if(String(c.tipo || '').toLowerCase() === 'gasto') (grupos[grp] = grupos[grp] || []).push(c);
  });

  let html = '<h3 class="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Categorías</h3><div class="grid grid-cols-1 sm:grid-cols-2 gap-3">';
  for(let grp in grupos) {
    html += `<div class="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-sm">
      <p class="text-xs font-bold text-slate-800 mb-1.5">${esc(grp)}</p>
      <div class="space-y-1">`;
    grupos[grp].forEach(c => {
      html += `
      <div class="flex justify-between items-center text-[11px] border-b border-slate-50 pb-1 pt-1 group">
        <span class="text-slate-700 font-bold">${esc(c.categoria)}</span>
        <div class="flex items-center gap-2">
            <span class="text-slate-400 font-medium">Tope: ${S(c.presupuesto)}</span>
            <button onclick="window.abrirModalEdicionCategoria(${c.id})" class="text-sky-500 hover:text-sky-600 transition-colors p-1" title="Editar Categoría">
                <i class="fa-solid fa-pen"></i>
            </button>
        </div>
      </div>`;
    });
    html += `</div></div>`;
  }
  html += '</div>';
  cont.innerHTML = html;

  const viewConfig = document.getElementById('viewConfig');
  if (!viewConfig) return;

  // Bloque de Gestión de Tarjetas de Crédito
  let divTarjetas = document.getElementById('seccionTarjetasConfig');
  if (!divTarjetas) {
    divTarjetas = document.createElement('div');
    divTarjetas.id = 'seccionTarjetasConfig';
    divTarjetas.className = 'bg-white rounded-3xl border border-slate-200/80 p-5 shadow-sm mt-5';
    viewConfig.appendChild(divTarjetas);
  }

  const tarjetasCalc = calcularEstadoTarjetas();
  let tarjetasHtml = `
    <div class="flex justify-between items-center mb-4">
      <div>
        <h3 class="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
          <i class="fa-solid fa-credit-card text-indigo-500"></i> Tarjetas de Crédito
        </h3>
        <p class="text-[10px] text-slate-400 mt-0.5">Define la línea de crédito para controlar el saldo disponible y sumarlas automáticamente en la pestaña Créditos.</p>
      </div>
    </div>

    <form onsubmit="window.crearTarjetaCredito(event)" class="grid grid-cols-1 sm:grid-cols-6 gap-2.5 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/70 mb-4">
      <div class="sm:col-span-2">
        <label class="block text-[9px] font-bold text-slate-500 uppercase mb-1">Nombre Tarjeta</label>
        <input type="text" id="nuevaTcNombre" required placeholder="Ej: BBVA Tarjeta, BCP Visa..." class="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-xs font-bold">
      </div>
      <div>
        <label class="block text-[9px] font-bold text-slate-500 uppercase mb-1">Línea Total (S/)</label>
        <input type="number" step="0.01" min="1" id="nuevaTcLinea" required placeholder="3000.00" class="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-xs font-bold">
      </div>
      <div>
        <label class="block text-[9px] font-bold text-slate-500 uppercase mb-1">Consumo Previo</label>
        <input type="number" step="0.01" min="0" id="nuevaTcConsumoInicial" placeholder="0.00" class="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-xs font-bold">
      </div>
      <div class="grid grid-cols-2 gap-1.5">
        <div>
          <label class="block text-[9px] font-bold text-slate-500 uppercase mb-1">Corte</label>
          <input type="number" min="1" max="31" id="nuevaTcDiaCorte" placeholder="15" class="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-xs font-bold text-center">
        </div>
        <div>
          <label class="block text-[9px] font-bold text-slate-500 uppercase mb-1">Pago</label>
          <input type="number" min="1" max="31" id="nuevaTcDiaPago" placeholder="05" class="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-xs font-bold text-center">
        </div>
      </div>
      <div class="flex items-end">
        <button type="submit" class="w-full bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold py-2.5 px-3 rounded-xl text-xs transition-all">
          + Agregar
        </button>
      </div>
    </form>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
  `;

  if (tarjetasCalc.length === 0) {
    tarjetasHtml += `<p class="text-xs text-slate-400 col-span-2">No tienes tarjetas configuradas aún.</p>`;
  } else {
    tarjetasCalc.forEach(t => {
      tarjetasHtml += `
        <div class="border border-slate-200 rounded-2xl p-3.5 flex justify-between items-center bg-slate-50/50">
          <div>
            <p class="text-xs font-bold text-slate-800">${esc(t.nombre)}</p>
            <p class="text-[10px] text-slate-500 mt-0.5">Línea: <b>${S(t.linea)}</b> · Disp: <b class="text-indigo-600">${S(t.disponible)}</b></p>
            <p class="text-[9px] text-slate-400">Corte: día ${t.dia_corte || '—'} · Pago: día ${t.dia_pago || '—'}</p>
          </div>
          <div class="flex items-center gap-1.5">
            <button onclick="window.editarTarjetaCredito(${t.id})" class="bg-white border border-slate-200 text-slate-600 hover:text-indigo-600 px-2.5 py-1.5 rounded-xl text-[10px] font-bold transition-colors">
              <i class="fa-solid fa-pen"></i> Editar
            </button>
            <button onclick="window.eliminarTarjetaCredito(${t.id})" class="bg-rose-50 border border-rose-100 text-rose-600 hover:bg-rose-100 px-2.5 py-1.5 rounded-xl text-[10px] font-bold transition-colors" title="Desactivar">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>
      `;
    });
  }

  tarjetasHtml += `</div>`;
  divTarjetas.innerHTML = tarjetasHtml;

  if (!document.getElementById('seccionCambioClaveConfig')) {
      const divSeguridad = document.createElement('div');
      divSeguridad.id = 'seccionCambioClaveConfig';
      divSeguridad.className = 'bg-white rounded-3xl border border-slate-200/80 p-4 shadow-sm mt-4';
      divSeguridad.innerHTML = `
        <h3 class="text-xs font-bold text-slate-800 uppercase tracking-wider mb-3 flex items-center gap-2">
            <i class="fa-solid fa-key text-sky-500"></i> Cambiar Contraseña
        </h3>
        <form onsubmit="window.cambiarClaveWeb(event)" class="space-y-3">
            <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Nueva Contraseña</label>
                <input type="password" id="nuevaClaveWeb" required placeholder="Mínimo 6 caracteres" class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500">
            </div>
            <button type="submit" id="btnCambiarClaveWeb" class="w-full bg-slate-900 active:scale-95 text-white font-bold py-2.5 rounded-xl text-xs shadow-md transition-all">
                Actualizar Contraseña
            </button>
        </form>
      `;
      viewConfig.appendChild(divSeguridad);
  }
}

window.crearTarjetaCredito = async function(e) {
  if (e) e.preventDefault();
  const nombre = document.getElementById('nuevaTcNombre')?.value.trim();
  const linea = parseFloat(document.getElementById('nuevaTcLinea')?.value || 0);
  const consumoInicial = parseFloat(document.getElementById('nuevaTcConsumoInicial')?.value || 0);
  const diaCorteVal = parseInt(document.getElementById('nuevaTcDiaCorte')?.value || '', 10);
  const diaPagoVal = parseInt(document.getElementById('nuevaTcDiaPago')?.value || '', 10);

  if (!nombre || linea <= 0) { toast('Completa nombre y línea válida', false); return; }

  const { error } = await supabase.from('tarjetas_credito').insert([{
    nombre,
    linea_total: linea,
    consumo_inicial: consumoInicial,
    dia_corte: isNaN(diaCorteVal) ? null : diaCorteVal,
    dia_pago: isNaN(diaPagoVal) ? null : diaPagoVal,
    activa: true
  }]);

  if (error) toast('Error al crear tarjeta: ' + error.message, false);
  else {
    toast('Tarjeta agregada con éxito', true);
    cargarDashboard();
  }
};

window.editarTarjetaCredito = async function(id) {
  const card = (cacheDatos.tarjetas || []).find(t => String(t.id) === String(id));
  if (!card) return;

  const nuevaLinea = prompt(`Nueva línea de crédito total para ${card.nombre} (S/):`, card.linea_total);
  if (nuevaLinea === null) return;
  const lineaNum = parseFloat(nuevaLinea);
  if (isNaN(lineaNum) || lineaNum <= 0) { toast('Monto inválido', false); return; }

  const nuevoInicial = prompt(`Consumo previo inicial de ${card.nombre} (S/):`, card.consumo_inicial || 0);
  if (nuevoInicial === null) return;
  const inicialNum = parseFloat(nuevoInicial) || 0;

  const nuevoCorte = prompt(`Día de corte de ${card.nombre} (1-31, opcional):`, card.dia_corte || '');
  const nuevoPago = prompt(`Día de pago de ${card.nombre} (1-31, opcional):`, card.dia_pago || '');

  const { error } = await supabase.from('tarjetas_credito').update({
    linea_total: lineaNum,
    consumo_inicial: inicialNum,
    dia_corte: nuevoCorte ? parseInt(nuevoCorte, 10) : null,
    dia_pago: nuevoPago ? parseInt(nuevoPago, 10) : null
  }).eq('id', id);

  if (error) toast('Error al actualizar tarjeta: ' + error.message, false);
  else {
    toast('Tarjeta actualizada', true);
    cargarDashboard();
  }
};

window.eliminarTarjetaCredito = async function(id) {
  if (!await confirmar('Desactivar tarjeta', 'Tus gastos históricos se mantendrán intactos.', 'Desactivar', true)) return;
  const { error } = await supabase.from('tarjetas_credito').update({ activa: false }).eq('id', id);
  if (error) toast('Error: ' + error.message, false);
  else {
    toast('Tarjeta desactivada', true);
    cargarDashboard();
  }
};

window.abrirModalEdicionCategoria = function(id) {
    const cat = cacheDatos.configuracion.find(c => c.id === id);
    if (!cat) return;
    
    let modal = document.getElementById('modalEditCat');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modalEditCat';
        modal.className = 'fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm hidden items-center justify-center p-4';
        document.body.appendChild(modal);
    }
    
    modal.innerHTML = `
    <div class="bg-white rounded-3xl p-5 max-w-sm w-full shadow-2xl animate-fade-in border border-slate-200">
        <h3 class="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <div class="w-8 h-8 rounded-xl bg-sky-50 text-sky-500 flex items-center justify-center"><i class="fa-solid fa-layer-group"></i></div>
            Editar Categoría
        </h3>
        <input type="hidden" id="editCatId" value="${cat.id}">
        <input type="hidden" id="editCatViejo" value="${esc(cat.categoria)}">
        <input type="hidden" id="editCatTipo" value="${esc(cat.tipo)}">
        
        <div class="space-y-3">
            <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Nombre de Subcategoría</label>
                <input type="text" id="editCatNombre" value="${esc(cat.categoria)}" class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500">
            </div>
            
            <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Grupo Principal</label>
                <input type="text" id="editCatGrupo" value="${esc(cat.grupo || '')}" class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500" ${String(cat.tipo).toLowerCase() === 'ingreso' ? 'disabled' : ''}>
            </div>
            
            <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Tope / Presupuesto</label>
                <input type="number" id="editCatTope" value="${cat.presupuesto || 0}" step="0.01" class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500">
            </div>
        </div>
        
        <div class="flex gap-2 mt-5">
            <button onclick="document.getElementById('modalEditCat').classList.add('hidden')" class="flex-1 bg-slate-100 active:scale-95 text-slate-600 font-bold py-3 rounded-xl text-xs transition-all">Cancelar</button>
            <button onclick="window.guardarEdicionCategoria()" class="flex-1 bg-sky-500 active:scale-95 text-white font-bold py-3 rounded-xl text-xs shadow-lg shadow-sky-500/30 transition-all">Guardar Cambios</button>
        </div>
    </div>`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

window.guardarEdicionCategoria = async function() {
    const id = document.getElementById('editCatId').value;
    const viejoNombre = document.getElementById('editCatViejo').value;
    const tipo = document.getElementById('editCatTipo').value;
    const nuevoNombre = document.getElementById('editCatNombre').value.trim();
    const nuevoGrupo = document.getElementById('editCatGrupo').value.trim();
    const nuevoTope = parseFloat(document.getElementById('editCatTope').value) || 0;
    
    if (!nuevoNombre) { toast('El nombre no puede estar vacío', false); return; }
    
    try {
        const btn = document.querySelector('#modalEditCat button.bg-sky-500');
        if(btn) { btn.innerText = 'Guardando...'; btn.disabled = true; }

        const { error: errConf } = await supabase.from('configuracion').update({
            categoria: nuevoNombre,
            grupo: String(tipo).toLowerCase() === 'gasto' ? nuevoGrupo : null,
            presupuesto: nuevoTope
        }).eq('id', id);
        if (errConf) throw errConf;
        
        if (nuevoNombre !== viejoNombre) {
            const tabla = String(tipo).toLowerCase() === 'gasto' ? 'gastos' : 'ingresos';
            const { error: errHis } = await supabase.from(tabla).update({ categoria: nuevoNombre }).eq('categoria', viejoNombre);
            if (errHis) throw errHis;
        }
        
        toast('Categoría y registros actualizados', true);
        document.getElementById('modalEditCat').classList.add('hidden');
        cargarDashboard();
    } catch(e) {
        toast('Error: ' + e.message, false);
        const btn = document.querySelector('#modalEditCat button.bg-sky-500');
        if(btn) { btn.innerText = 'Guardar Cambios'; btn.disabled = false; }
    }
}

window.guardarCategoria = async function(e) {
  if(e) e.preventDefault();
  const getE = i => document.getElementById(i);
  const payload = {
    tipo: getE('confTipo')?.value || 'Gasto',
    grupo: getE('confGrupo')?.value || null,
    categoria: getE('confCategoria')?.value || 'Nueva',
    presupuesto: parseFloat(getE('confPresupuesto')?.value || 0) || 0
  };

  const { error } = await supabase.from('configuracion').insert([payload]);
  if(error) toast('Error al crear categoría', false);
  else {
    getE('formCategoria')?.reset();
    toast('Categoría creada exitosamente', true);
    cargarDashboard();
  }
}

window.togglePorTipo = function() {
  const confTipo = document.getElementById('confTipo');
  if(!confTipo) return;
  const esIngreso = confTipo.value === 'Ingreso';
  if(document.getElementById('divConfGrupo')) document.getElementById('divConfGrupo').style.display = esIngreso ? 'none' : 'block';
  if(document.getElementById('divConfPresupuesto')) document.getElementById('divConfPresupuesto').style.display = esIngreso ? 'none' : 'block';
}

function inicializarModuloMetas() {
  const dashView = document.getElementById('viewDash');
  if (!dashView) return;

  let viewMetas = document.getElementById('viewMetas');
  if (!viewMetas) {
      viewMetas = document.createElement('div');
      viewMetas.id = 'viewMetas';
      viewMetas.className = 'w-full pb-24 lg:pb-8 px-4 max-w-7xl mx-auto hidden';
      dashView.parentNode.insertBefore(viewMetas, dashView.nextSibling);
  }

  const navItems = document.querySelectorAll('.nav-item');
  const navContainers = new Set();
  navItems.forEach(item => navContainers.add(item.parentNode));

  navContainers.forEach(navContainer => {
      if (navContainer.id !== 'navMovil' && !navContainer.querySelector('.nav-item[data-vista="metas"]')) {
          const templateBtn = navContainer.querySelector('.nav-item');
          if (!templateBtn) return;
          
          const btnMetas = templateBtn.cloneNode(true);
          btnMetas.dataset.vista = 'metas';
          btnMetas.classList.remove('activo');
          btnMetas.innerHTML = '<i class="fa-solid fa-bullseye text-lg"></i> <span>Metas</span>';
          
          const btnAjustes = navContainer.querySelector('.nav-item[data-vista="config"]');
          if (btnAjustes) navContainer.insertBefore(btnMetas, btnAjustes);
          else navContainer.appendChild(btnMetas);
          
          btnMetas.addEventListener('click', () => window.mostrarVista('metas'));
      }
  });
}

window.renderMetasAhorro = function() {
    const contenedor = document.getElementById('viewMetas');
    if (!contenedor) return;

    let totalAhorrado = 0;
    (cacheDatos.metas || []).forEach(m => {
        totalAhorrado += (Number(m.monto_actual) || 0);
    });

    let html = `
    <div class="space-y-4 mt-4 animate-fade-in">
        <div class="bg-slate-900 rounded-3xl p-5 border border-slate-800 shadow-xl shadow-slate-900/10 relative overflow-hidden">
            <div class="absolute -top-12 -right-12 w-32 h-32 bg-sky-500/10 rounded-full blur-2xl pointer-events-none"></div>
            <div class="flex justify-between items-center mb-6 relative z-10">
                <div>
                    <h2 class="text-lg font-black text-white flex items-center gap-2">
                        <i class="fa-solid fa-bullseye text-sky-400"></i> Metas de Ahorro
                    </h2>
                    <p class="text-[10px] text-slate-400 mt-0.5">Dinero reservado global: <b class="text-white">${S(totalAhorrado)}</b></p>
                </div>
                <button onclick="window.abrirModalNuevaMeta()" class="bg-sky-500 hover:bg-sky-400 active:scale-95 text-white w-9 h-9 rounded-xl flex items-center justify-center shadow-lg shadow-sky-500/30 transition-all flex-shrink-0">
                    <i class="fa-solid fa-plus"></i>
                </button>
            </div>
            
            <div class="space-y-3 relative z-10">
    `;

    if (!cacheDatos.metas || cacheDatos.metas.length === 0) {
        html += `<p class="text-xs text-slate-400 text-center py-4">No tienes metas de ahorro registradas.</p>`;
    } else {
        cacheDatos.metas.forEach(m => {
            const actual = Number(m.monto_actual) || 0;
            const obj = Number(m.monto_objetivo) || 1;
            const porc = Math.min(100, Math.round((actual / obj) * 100));
            const color = porc >= 100 ? 'bg-emerald-400' : 'bg-sky-400';
            const hoverColor = porc >= 100 ? 'group-hover:text-emerald-300' : 'group-hover:text-sky-300';
            const textColor = porc >= 100 ? 'text-emerald-400' : 'text-sky-400';

            html += `
                <div onclick="window.abrirModalEdicionMeta(${m.id})" class="bg-slate-800/60 p-4 rounded-2xl border border-slate-700/50 hover:bg-slate-800 transition-colors cursor-pointer group shadow-sm">
                    <div class="flex justify-between items-end mb-2">
                        <div>
                            <span class="text-xs font-bold text-slate-200 block mb-0.5">${esc(m.nombre)}</span>
                            <span class="text-[9px] text-slate-400">Progreso: ${porc}%</span>
                        </div>
                        <div class="text-right">
                            <span class="text-[10px] text-slate-300 font-medium"><b class="text-white text-sm">${S(actual)}</b> / ${S(obj)}</span>
                        </div>
                    </div>
                    <div class="w-full bg-slate-950 rounded-full h-2 mb-2"><div class="${color} h-2 rounded-full transition-all" style="width: ${porc}%"></div></div>
                    <p class="text-[10px] ${textColor} font-bold text-right ${hoverColor} transition-colors">Gestionar Meta <i class="fa-solid fa-arrow-right ml-1"></i></p>
                </div>
            `;
        });
    }

    html += `</div></div></div>`;
    contenedor.innerHTML = html;
};

window.abrirModalNuevaMeta = function() {
    let modal = document.getElementById('modalNuevaMeta');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modalNuevaMeta';
        modal.className = 'fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm hidden items-center justify-center p-4';
        document.body.appendChild(modal);
    }
    
    modal.innerHTML = `
    <div class="bg-white rounded-3xl p-5 max-w-sm w-full shadow-2xl animate-fade-in border border-slate-200">
        <h3 class="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <div class="w-8 h-8 rounded-xl bg-sky-50 text-sky-500 flex items-center justify-center"><i class="fa-solid fa-bullseye"></i></div>
            Crear Nueva Meta
        </h3>
        
        <form onsubmit="window.guardarNuevaMeta(event)" class="space-y-3">
            <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Nombre de la Meta</label>
                <input type="text" id="nuevaMetaNombre" required placeholder="Ej: Viaje, Auto, Emergencia..." class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500">
            </div>
            
            <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Monto Objetivo (Meta Final)</label>
                <input type="number" id="nuevaMetaObjetivo" required step="0.01" min="1" placeholder="0.00" class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500">
            </div>
            
            <div class="flex gap-2 mt-5">
                <button type="button" onclick="document.getElementById('modalNuevaMeta').classList.add('hidden')" class="flex-1 bg-slate-100 active:scale-95 text-slate-600 font-bold py-3 rounded-xl text-xs transition-all">Cancelar</button>
                <button type="submit" class="flex-1 bg-sky-500 active:scale-95 text-white font-bold py-3 rounded-xl text-xs shadow-lg shadow-sky-500/30 transition-all">Crear Meta</button>
            </div>
        </form>
    </div>`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

window.guardarNuevaMeta = async function(e) {
    if(e) e.preventDefault();
    const nombre = document.getElementById('nuevaMetaNombre').value.trim();
    const objetivo = parseFloat(document.getElementById('nuevaMetaObjetivo').value) || 0;
    
    if(!nombre || objetivo <= 0) { toast('Revisa los datos', false); return; }
    
    try {
        const btn = document.querySelector('#modalNuevaMeta button[type="submit"]');
        if(btn) { btn.innerText = 'Guardando...'; btn.disabled = true; }

        const payload = {
            nombre: nombre,
            monto_objetivo: objetivo,
            monto_actual: 0
        };

        const { error } = await supabase.from('metas').insert([payload]);
        if (error) throw error;
        
        toast('Meta creada con éxito', true);
        document.getElementById('modalNuevaMeta').classList.add('hidden');
        cargarDashboard();
    } catch(err) {
        toast('Error al crear meta: ' + err.message, false);
        const btn = document.querySelector('#modalNuevaMeta button[type="submit"]');
        if(btn) { btn.innerText = 'Crear Meta'; btn.disabled = false; }
    }
}

window.abrirModalEdicionMeta = function(id) {
    const meta = (cacheDatos.metas || []).find(m => m.id === id);
    if (!meta) return;
    
    let modal = document.getElementById('modalEdicionMeta');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modalEdicionMeta';
        modal.className = 'fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm hidden items-center justify-center p-4';
        document.body.appendChild(modal);
    }
    
    modal.innerHTML = `
    <div class="bg-white rounded-3xl p-5 max-w-sm w-full shadow-2xl animate-fade-in border border-slate-200">
        <h3 class="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <div class="w-8 h-8 rounded-xl bg-sky-50 text-sky-500 flex items-center justify-center"><i class="fa-solid fa-pen"></i></div>
            Gestionar Meta
        </h3>
        
        <form onsubmit="window.guardarEdicionMeta(event, ${meta.id})" class="space-y-3">
            <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Nombre de la Meta</label>
                <input type="text" id="editMetaNombre" required value="${esc(meta.nombre)}" class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500">
            </div>
            
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Monto Actual</label>
                    <input type="number" id="editMetaActual" required step="0.01" min="0" value="${meta.monto_actual || 0}" class="w-full bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl p-3 text-xs font-bold outline-none focus:border-emerald-500">
                </div>
                <div>
                    <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Monto Objetivo</label>
                    <input type="number" id="editMetaObjetivo" required step="0.01" min="1" value="${meta.monto_objetivo || 1}" class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-bold text-slate-800 outline-none focus:border-sky-500">
                </div>
            </div>
            
            <div class="flex flex-col gap-2 mt-5">
                <div class="flex gap-2">
                    <button type="button" onclick="document.getElementById('modalEdicionMeta').classList.add('hidden')" class="flex-1 bg-slate-100 active:scale-95 text-slate-600 font-bold py-3 rounded-xl text-xs transition-all">Cancelar</button>
                    <button type="submit" class="flex-1 bg-sky-500 active:scale-95 text-white font-bold py-3 rounded-xl text-xs shadow-lg shadow-sky-500/30 transition-all">Guardar</button>
                </div>
                <button type="button" onclick="window.eliminarMeta(${meta.id})" class="w-full bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold py-3 rounded-xl transition-all text-[11px] border border-rose-100 flex items-center justify-center gap-1 mt-1">
                    <i class="fa-solid fa-trash"></i> Eliminar Meta Permanentemente
                </button>
            </div>
        </form>
    </div>`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

window.guardarEdicionMeta = async function(e, id) {
    if(e) e.preventDefault();
    const nombre = document.getElementById('editMetaNombre').value.trim();
    const objetivo = parseFloat(document.getElementById('editMetaObjetivo').value) || 0;
    const actual = parseFloat(document.getElementById('editMetaActual').value) || 0;
    
    if(!nombre || objetivo <= 0 || actual < 0) { toast('Revisa los datos', false); return; }
    
    try {
        const btn = document.querySelector('#modalEdicionMeta button[type="submit"]');
        if(btn) { btn.innerText = 'Guardando...'; btn.disabled = true; }

        const payload = {
            nombre: nombre,
            monto_objetivo: objetivo,
            monto_actual: actual
        };

        const { error } = await supabase.from('metas').update(payload).eq('id', id);
        if (error) throw error;
        
        toast('Meta actualizada', true);
        document.getElementById('modalEdicionMeta').classList.add('hidden');
        cargarDashboard();
    } catch(err) {
        toast('Error al actualizar: ' + err.message, false);
        const btn = document.querySelector('#modalEdicionMeta button[type="submit"]');
        if(btn) { btn.innerText = 'Guardar'; btn.disabled = false; }
    }
}

window.eliminarMeta = async function(id) {
    if (!await confirmar('Eliminar meta', 'El dinero apartado no se registrará como gasto; solo se quitará la meta de la lista.', 'Eliminar', true)) return;
    
    try {
        const { error } = await supabase.from('metas').delete().eq('id', id);
        if (error) throw error;
        
        toast('Meta eliminada', true);
        document.getElementById('modalEdicionMeta').classList.add('hidden');
        cargarDashboard();
    } catch(err) {
        toast('Error al eliminar: ' + err.message, false);
    }
}
