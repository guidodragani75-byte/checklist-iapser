/**
 * PORTAL DE LEGAJO DIGITAL HyS - IAPSER ART
 * Versión 2.0: Arquitectura modular con 3 vistas especializadas:
 * 1) Ficha & Carga por Sede (operativo)
 * 2) Matriz de Cumplimiento Anual (grilla con cantidades y filtro de año)
 * 3) Repositorio Global de Documentos (auditoría y archivos en Drive)
 */

// URL oficial por defecto del Webhook de Google Apps Script
const DEFAULT_SHEETS_WEBHOOK_URL = 'https://script.google.com/macros/s/AKfycbxJf_ebJ4MZRcbrSSn-K-PJCRZNAUSSfCkRt3LM8gDeKz-o47cQ3bjvXnFcE8-RjsFu/exec';

// Endpoint compartido de Gemini IA (misma API Gemini 3.5 Flash Lite activa en IAPSER Gerenciadas)
const DEFAULT_GEMINI_OCR_URL = 'https://script.google.com/macros/s/AKfycbw8JBrmXonEGfn0ypWzXRaVrzuPdi8CNN4sqRVtOFvWpKvu1Jeq5_IRyPXN84lX8xqilQ/exec';

let _geminiLegajoDisponible = null; // null = sin probar, true/false cacheado por sesión

/**
 * Envía el PDF o imagen a la API Gemini IA (via Apps Script) para clasificar
 * con precisión el tipo de documento (CV 1 hoja vs Informe de gestión vs protocolos)
 * y extraer la fecha real de la actividad. Devuelve null si no está disponible o excede 14.5 MB.
 */
async function analizarDocumentoConGemini(fileBase64, mimeType, nombreArchivo, numPages = 0) {
  if (!fileBase64 || _geminiLegajoDisponible === false) return null;
  // Límite seguro de payload Apps Script / Gemini (~14.5 MB decodificados)
  if (fileBase64.length * 0.75 > 14.5 * 1024 * 1024) {
    console.warn('Gemini IA omitido (archivo supera 14.5 MB), usando respaldo local:', nombreArchivo);
    return null;
  }
  const mime = String(mimeType || 'application/pdf').toLowerCase().trim();
  const payload = JSON.stringify({
    action: 'analyzeLegajoDoc',
    fileBase64: fileBase64,
    mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime,
    nombreArchivo: nombreArchivo || '',
    numPages: Number(numPages) || 0
  });
  try {
    const resp = await fetch(DEFAULT_GEMINI_OCR_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: payload
    });
    const j = await resp.json();
    if (j && j.ok && j.data) {
      _geminiLegajoDisponible = true;
      return {
        source: 'gemini',
        model: j.model || 'gemini-3.5-flash-lite',
        tipoActividad: j.data.tipoActividad || '',
        actividadesIncluidas: Array.isArray(j.data.actividadesIncluidas) ? j.data.actividadesIncluidas : [],
        cuit: j.data.cuit ? String(j.data.cuit).replace(/\D/g, '') : '',
        organismo: j.data.organismo ? String(j.data.organismo).trim() : '',
        nroEstab: (j.data.nroEstab !== undefined && j.data.nroEstab !== null && String(j.data.nroEstab).trim() !== '') ? String(j.data.nroEstab).trim() : '',
        fecha: j.data.fecha || '',
        confianza: j.data.confianza || 'media',
        motivo: j.data.motivo || ''
      };
    }
    if (j && j.reason === 'no_api_key') {
      _geminiLegajoDisponible = false;
    } else if (j && !j.ok) {
      console.warn('Gemini IA respaldo local:', j.reason || j.error || j);
    }
  } catch (err) {
    console.warn('Gemini IA no disponible, usando respaldo OCR local:', err);
  }
  return null;
}

// Claves de LocalStorage
const STORAGE_KEYS = {
  LEGAJO_DB: 'iapser_legajo_actividades_v1',
  WEBHOOK_URL: 'hys_sheets_webhook_url',
  DRIVE_ROOT_ID: 'iapser_drive_root_id',
  CURRENT_EST_ID: 'hys_current_est_id',
  CUSTOM_ACTIVITIES: 'iapser_custom_activities_v1',
  MODULO_ACTIVO: 'iapser_modulo_activo_v1',
  CARPETAS_MENSUALES: 'iapser_carpetas_mensuales_v1',
  CARPETAS_ESTABLECIMIENTOS: 'iapser_carpetas_establecimientos_v1',
  PARENT_MENSUAL_URL: 'iapser_parent_mensual_url',
  SUPERFICIES_DB: 'iapser_superficies_db',
  SHEET_SUPERFICIES_URL: 'iapser_sheet_superficies_url'
};

// Catálogo maestro de actividades
const CATALOGO_ACTIVIDADES = {
  constancia_visita: {
    id: 'constancia_visita',
    codigo: 'CV',
    nombre: 'Constancia de Visita (CV)',
    subtitulo: 'Formulario oficial SRT de constancia de visita firmado in situ por las partes',
    icono: '📝',
    color: '#0284c7',
    permiteMultiples: true
  },
  informe_tecnico: {
    id: 'informe_tecnico',
    codigo: 'INFORME',
    nombre: 'Informe Fotográfico',
    subtitulo: 'Informe fotográfico de relevamiento, desvíos detectados y mejoras recomendadas',
    icono: '📷',
    color: '#0f766e',
    permiteMultiples: true
  },
  confeccion_rgrl: {
    id: 'confeccion_rgrl',
    codigo: 'RGRL',
    nombre: 'Confección de RGRL',
    subtitulo: 'Relevamiento General de Riesgos Laborales (Dec. 351/79)',
    icono: '📋',
    color: '#1e40af',
    permiteMultiples: false,
    esChecklist: true
  },
  confeccion_rar: {
    id: 'confeccion_rar',
    codigo: 'RAR',
    nombre: 'Confección de RAR',
    subtitulo: 'Relevamiento de Agentes de Riesgo (Nómina de expuestos SRT)',
    icono: '👥',
    color: '#0369a1',
    permiteMultiples: false
  },
  muestra_agua: {
    id: 'muestra_agua',
    codigo: 'AGUA_TOMA',
    nombre: 'Muestra de Agua (Toma in situ)',
    subtitulo: 'Fase 1: Muestreo preventor en sede y remisión a laboratorio',
    icono: '💧',
    color: '#0284c7',
    esAguaEtapa1: true,
    permiteMultiples: false
  },
  analisis_agua: {
    id: 'analisis_agua',
    codigo: 'AGUA_PROTOCOLO',
    nombre: 'Análisis de Agua (Protocolo)',
    subtitulo: 'Fase 2: Dictamen de Laboratorio (Físico-Químico y Bacteriológico)',
    icono: '🔬',
    color: '#0f766e',
    esAguaEtapa2: true,
    permiteMultiples: false
  },
  medicion_pat: {
    id: 'medicion_pat',
    codigo: 'PAT',
    nombre: 'Puesta a Tierra (PAT)',
    subtitulo: 'Protocolo Res. SRT 900/15 y continuidad de masas',
    icono: '⚡',
    color: '#b45309',
    permiteMultiples: false
  },
  medicion_ruido: {
    id: 'medicion_ruido',
    codigo: 'RUIDO',
    nombre: 'Medición de Ruido',
    subtitulo: 'Protocolo Res. SRT 85/12 en puestos y áreas operativas',
    icono: '🔊',
    color: '#b91c1c',
    permiteMultiples: false
  },
  medicion_iluminacion: {
    id: 'medicion_iluminacion',
    codigo: 'ILUM',
    nombre: 'Medición de Iluminación',
    subtitulo: 'Protocolo Res. SRT 84/12 y evaluación de luxes por puesto',
    icono: '💡',
    color: '#d97706',
    permiteMultiples: false
  },
  res_886: {
    id: 'res_886',
    codigo: 'RES886',
    nombre: 'Ergonomía Res. 886/15 SRT',
    subtitulo: 'Evaluación ergonómica inicial y planillas por puesto de trabajo',
    icono: '🪑',
    color: '#7c3aed',
    permiteMultiples: true // Varios puestos en el mismo establecimiento
  },
  capacitaciones: {
    id: 'capacitaciones',
    codigo: 'CAPACITACION',
    nombre: 'Capacitaciones HyS',
    subtitulo: 'Cursos y charlas preventivas dictadas al personal',
    icono: '🎓',
    color: '#4338ca',
    permiteMultiples: true // Varios temas en distintas fechas
  },
  carga_fuego: {
    id: 'carga_fuego',
    codigo: 'CARGA_FUEGO',
    nombre: 'Evaluación de Carga de Fuego',
    subtitulo: 'Memoria de cálculo térmico y potencial extintor (Dec. 351/79)',
    icono: '🔥',
    color: '#c2410c',
    permiteMultiples: false
  },
  simulacro: {
    id: 'simulacro',
    codigo: 'SIMULACRO',
    nombre: 'Simulacro de Evacuación',
    subtitulo: 'Práctica de emergencia, tiempos de respuesta y plan de mejora',
    icono: '🚨',
    color: '#be123c',
    permiteMultiples: true
  },
  vigilancia_svcc: {
    id: 'vigilancia_svcc',
    codigo: 'SVCC',
    nombre: 'Vigilancia Cancerígenos (SVCC)',
    subtitulo: 'Sistema de Vigilancia y Control de Cancerígenos (Res. SRT 81/19)',
    icono: '☣️',
    color: '#7c3aed',
    permiteMultiples: false
  }
};

// Estado global de la aplicación
const AppState = {
  moduloActivo: 'ficha', // 'ficha' | 'matriz' | 'repositorio'
  establecimientos: {},
  establecimientoSeleccionado: null,
  actividadesRegistradas: {}, // estId -> array de actividades
  carpetasMensuales: {}, // key -> { key: "2026-10", label: "2026-10 (Octubre)", url: "...", id: "..." }
  carpetasEstablecimientos: {}, // estId -> { url: "...", id: "...", folderName: "...", orgFolderUrl: "...", orgFolderName: "..." }
  parentMensualUrl: '',
  superficies: {}, // estId -> { idSede, nroEstab, superficie, requiereMediciones }
  sheetSuperficiesUrl: 'https://docs.google.com/spreadsheets/d/1-eQvCHv3LB6C2ydjY_fXwWEY67e5vbE4GNWIBKSrMfE/edit#gid=1756568834',
  
  // Filtros Vista 1 (Ficha)
  filtroTexto: '',
  filtroOrganismo: '',
  filtroLocalidad: '',
  filtroSuperficie: '',
  filtroMes: 'todos',
  filtroSoloConActividad: false,
  filtroEstadoActividad: 'todos', // 'todos' | 'con_actividad' | 'sin_actividad'
  filtrosFaltantes: new Set(),
  
  // Filtros Vista 2 (Matriz)
  matrizAnio: '2026',
  matrizMes: 'todos', // 'todos' | '01'...'12'
  matrizModoVista: 'actividades', // 'actividades' | 'meses'
  matrizFiltroOrg: '',
  matrizFiltroLoc: '',
  matrizFiltroTexto: '',
  matrizFiltroDocs: '',

  // Filtros Vista 3 (Repositorio)
  repoFiltroOrg: '',
  repoFiltroAct: '',
  repoFiltroMes: '',
  repoFiltroTexto: '',

  customActivities: [],
  estaSincronizando: false,
  vistaActividadesModo: (typeof localStorage !== 'undefined' && localStorage.getItem('hys_vista_actividades_modo')) || 'cards', // 'cards' | 'grilla'
  ultimoEstabSubidoId: (typeof localStorage !== 'undefined' && localStorage.getItem('hys_ultimo_estab_subido')) || null
};
if (typeof window !== 'undefined') {
  window.AppState = AppState;
}

const MESES_NOMBRES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

// Convertir cualquier fecha (DD/MM/AAAA, YYYY-MM-DD, YYYY-DD-MM, YYYYMMDD, texto) a formato ISO YYYY-MM-DD
function convertirDdmmaaaAIso(fechaStr) {
  if (!fechaStr) return '';
  let s = String(fechaStr).trim().split('T')[0].split(' ')[0].trim();
  if (s === '' || s === 'S/F') return '';

  // 1. Caso YYYY-something-something (ej: 2026-09-30 o 2026-30-09)
  const mIso = s.match(/^(\d{4})[-_\.\/](\d{1,2})[-_\.\/](\d{1,2})/);
  if (mIso) {
    const y = mIso[1];
    const p1 = parseInt(mIso[2], 10);
    const p2 = parseInt(mIso[3], 10);
    if (p1 > 12 && p2 <= 12) {
      // YYYY-DD-MM -> convertir a YYYY-MM-DD
      return `${y}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
    }
    return `${y}-${String(p1).padStart(2, '0')}-${String(p2).padStart(2, '0')}`;
  }

  // 2. Caso DD/MM/YYYY o DD-MM-YYYY
  const mDmy = s.match(/^(\d{1,2})[-_\.\/](\d{1,2})[-_\.\/](\d{4})/);
  if (mDmy) {
    const p1 = parseInt(mDmy[1], 10);
    const p2 = parseInt(mDmy[2], 10);
    const y = mDmy[3];
    if (p1 <= 12 && p2 > 12) {
      // MM/DD/YYYY -> YYYY-MM-DD
      return `${y}-${String(p1).padStart(2, '0')}-${String(p2).padStart(2, '0')}`;
    }
    // DD/MM/YYYY -> YYYY-MM-DD
    return `${y}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
  }

  // 3. Compacto de 8 dígitos: YYYYMMDD o YYYYDDMM (ej: 20263009 o 20260930)
  const m8Iso = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m8Iso) {
    const y = m8Iso[1];
    const p1 = parseInt(m8Iso[2], 10);
    const p2 = parseInt(m8Iso[3], 10);
    if (p1 > 12 && p2 <= 12) {
      return `${y}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
    }
    return `${y}-${String(p1).padStart(2, '0')}-${String(p2).padStart(2, '0')}`;
  }

  // 4. Compacto latino de 8 dígitos: DDMMYYYY
  const m8Dmy = s.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (m8Dmy) {
    return `${m8Dmy[3]}-${m8Dmy[2]}-${m8Dmy[1]}`;
  }

  // 5. Expresión formal con nombre de mes en español (ej: "30 de septiembre de 2026")
  const mesesMap = {
    enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06',
    julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10',
    noviembre: '11', diciembre: '12'
  };
  const mTxt = s.match(/([0-2]?[0-9]|3[01])\s+(?:de\s+)?([a-zA-Z]+)\s+(?:de\s+)?(202[0-9]|203[0-9])/i);
  if (mTxt && mesesMap[mTxt[2].toLowerCase()]) {
    const d = mTxt[1].padStart(2, '0');
    const mo = mesesMap[mTxt[2].toLowerCase()];
    return `${mTxt[3]}-${mo}-${d}`;
  }

  return s;
}
window.normalizarTipoActividad = normalizarTipoActividad;
window.convertirDdmmaaaAIso = convertirDdmmaaaAIso;

function parsearAnioMesCliente(fecha) {
  if (!fecha || String(fecha).trim() === '' || String(fecha).trim() === 'S/F') {
    return {
      key: '',
      label: 'Sin Fecha',
      anio: null,
      mes: null
    };
  }

  const iso = convertirDdmmaaaAIso(fecha);
  let anio = null;
  let mes = null;

  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const p = iso.split('-');
    anio = parseInt(p[0], 10);
    mes = parseInt(p[1], 10);
  } else {
    // Si contiene nombre de mes en español o año suelto
    const s = String(fecha).toLowerCase();
    const mesesMap = {
      enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
      julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10,
      noviembre: 11, diciembre: 12
    };
    for (const [mNombre, mNum] of Object.entries(mesesMap)) {
      if (s.includes(mNombre)) {
        mes = mNum;
        break;
      }
    }
    const matchYear = String(fecha).match(/\b(202[0-9]|203[0-9])\b/);
    if (matchYear) anio = parseInt(matchYear[1], 10);
  }

  if (!anio || !mes || isNaN(anio) || isNaN(mes) || mes < 1 || mes > 12) {
    return {
      key: '',
      label: 'Sin Fecha',
      anio: null,
      mes: null
    };
  }

  const mesStr = (mes < 10 ? '0' : '') + mes;
  const mesNombre = MESES_NOMBRES[mes - 1] || 'Mes';
  return {
    key: `${anio}-${mesStr}`,
    label: `${anio}-${mesStr} (${mesNombre})`,
    anio: anio,
    mes: mes
  };
}
window.parsearAnioMesCliente = parsearAnioMesCliente;

function guardarCarpetasMensualesLocal() {
  try {
    localStorage.setItem(STORAGE_KEYS.CARPETAS_MENSUALES, JSON.stringify(AppState.carpetasMensuales));
    if (AppState.parentMensualUrl) {
      localStorage.setItem(STORAGE_KEYS.PARENT_MENSUAL_URL, AppState.parentMensualUrl);
    }
  } catch(e) {}
}

function cargarCarpetasMensualesLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CARPETAS_MENSUALES);
    if (raw) {
      const parsed = JSON.parse(raw);
      const ahora = new Date();
      const maxPeriodoNum = (ahora.getFullYear() * 100) + (ahora.getMonth() + 1);
      const cleaned = {};
      Object.keys(parsed).forEach(k => {
        const item = parsed[k];
        if (!item) return;
        const m = String(k).match(/^(\d{4})[-_\.]?(\d{2})/);
        if (m) {
          const y = parseInt(m[1], 10);
          const mon = parseInt(m[2], 10);
          if (y * 100 + mon > maxPeriodoNum || y < 2020) {
            return; // Descartar meses futuros (ej: 2028) o anteriores a 2020
          }
          const canonKey = `${y}-${mon < 10 ? '0' : ''}${mon}`;
          cleaned[canonKey] = {
            ...item,
            key: canonKey
          };
        }
      });
      AppState.carpetasMensuales = cleaned;
      guardarCarpetasMensualesLocal();
    }
    const pUrl = localStorage.getItem(STORAGE_KEYS.PARENT_MENSUAL_URL);
    if (pUrl) AppState.parentMensualUrl = pUrl;
  } catch(e) {}
}

function guardarCarpetasEstablecimientosLocal() {
  try {
    localStorage.setItem(STORAGE_KEYS.CARPETAS_ESTABLECIMIENTOS, JSON.stringify(AppState.carpetasEstablecimientos));
  } catch(e) {}
}

function cargarCarpetasEstablecimientosLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CARPETAS_ESTABLECIMIENTOS);
    if (raw) {
      AppState.carpetasEstablecimientos = JSON.parse(raw);
      // Purgar enlaces viejos a carpetas vacías o duplicadas
      Object.keys(AppState.carpetasEstablecimientos).forEach(k => {
        const item = AppState.carpetasEstablecimientos[k];
        if (item && item.url && item.url.includes('1f41X_F7MUM3yXdJsV0gLSroIeOnutI_V')) {
          delete AppState.carpetasEstablecimientos[k];
        }
      });
      guardarCarpetasEstablecimientosLocal();
    }
  } catch(e) {
    AppState.carpetasEstablecimientos = {};
  }
}

// ==================== INICIALIZACIÓN ====================
document.addEventListener('DOMContentLoaded', () => {
  initStorage();
  cargarCarpetasMensualesLocal();
  cargarCarpetasEstablecimientosLocal();
  cargarEstablecimientos();
  cargarLegajoLocal();
  renderFiltrosOrganismos();
  renderFiltrosLocalidades();
  actualizarSelectorMesesSedes();
  renderListaEstablecimientos();

  // 1. Configurar escuchadores de eventos inmediatamente para asegurar que los filtros funcionen siempre
  setupEventListeners();

  // 2. Restaurar módulo activo si fue guardado
  const savedModulo = localStorage.getItem(STORAGE_KEYS.MODULO_ACTIVO);
  if (savedModulo && ['sedes', 'metricas', 'matriz', 'repositorio', 'logistica'].includes(savedModulo)) {
    cambiarVistaPrincipal(savedModulo);
  } else {
    cambiarVistaPrincipal('sedes');
  }

  // 3. Seleccionar por defecto el establecimiento guardado o el primero del listado
  const urlParams = new URLSearchParams(window.location.search);
  const paramEstId = urlParams.get('estId') || localStorage.getItem(STORAGE_KEYS.CURRENT_EST_ID);
  
  if (paramEstId && AppState.establecimientos[paramEstId]) {
    seleccionarEstablecimiento(paramEstId);
  } else {
    const firstKey = Object.keys(AppState.establecimientos)[0];
    if (firstKey) {
      seleccionarEstablecimiento(firstKey);
    } else {
      deseleccionarEstablecimiento();
    }
  }

  consultarCarpetasMensualesDrive();

  // Inicializaciones para la nueva interfaz oficial
  try {
    actualizarKPIsPlanMaqueta();
    configurarDropzoneLateral();
  } catch(e) {
    console.warn('Init maqueta:', e);
  }

  // Sincronización automática con Google Sheets en segundo plano al iniciar
  setTimeout(() => {
    sincronizarConSheets(true).catch(e => console.warn('Aviso sincronización automática Sheets:', e));
  }, 1200);
});

function initStorage() {
  const current = (localStorage.getItem(STORAGE_KEYS.WEBHOOK_URL) || '').trim();
  if (!current || !current.startsWith('https://script.google.com/macros/s/') || !current.includes('/exec')) {
    localStorage.setItem(STORAGE_KEYS.WEBHOOK_URL, DEFAULT_SHEETS_WEBHOOK_URL);
  }

  // Purga obligatoria de caché local de Octubre 2026
  try {
    const purgeKey = 'iapser_purge_octubre_2026_v1';
    if (!localStorage.getItem(purgeKey)) {
      localStorage.removeItem(STORAGE_KEYS.LEGAJO_DB);
      localStorage.removeItem(STORAGE_KEYS.CARPETAS_MENSUALES);
      localStorage.removeItem(STORAGE_KEYS.CARPETAS_ESTABLECIMIENTOS);
      localStorage.setItem(purgeKey, 'done');
      console.log('Caché local de Octubre 2026 purgado exitosamente.');
    }
  } catch(e) {}
}

function getWebhookUrl() {
  const custom = (localStorage.getItem(STORAGE_KEYS.WEBHOOK_URL) || '').trim();
  if (custom && custom.startsWith('https://script.google.com/macros/s/') && custom.includes('/exec')) {
    return custom;
  }
  // Si en localStorage había un Script ID o una URL incompleta, restablecer a la oficial
  try {
    localStorage.setItem(STORAGE_KEYS.WEBHOOK_URL, DEFAULT_SHEETS_WEBHOOK_URL);
  } catch(e) {}
  return DEFAULT_SHEETS_WEBHOOK_URL;
}

// ==================== CONTROLADOR DE MÓDULOS (TABS) ====================
function cambiarModulo(moduloId, guardar = true) {
  if (moduloId === 'ficha' || moduloId === 'sedes') {
    cambiarVistaPrincipal('sedes');
    return;
  }
  if (moduloId === 'metricas') {
    cambiarVistaPrincipal('metricas');
    return;
  }
  if (moduloId === 'matriz' || moduloId === 'repositorio' || moduloId === 'logistica') {
    cambiarVistaPrincipal(moduloId);
    return;
  }

  AppState.moduloActivo = moduloId;
  if (guardar) localStorage.setItem(STORAGE_KEYS.MODULO_ACTIVO, moduloId);

  // Ocultar todas las vistas
  document.querySelectorAll('.modulo-vista').forEach(el => el.classList.add('hidden'));

  // Desactivar botones de tab
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.remove('active', 'border-b-2', 'border-amber-400', 'text-amber-300', 'bg-white/10');
    btn.classList.add('text-white/80');
  });

  // Activar vista y tab correspondiente
  const targetView = document.getElementById(`vista-${moduloId}`);
  const targetTab = document.getElementById(`tab-btn-${moduloId}`);

  if (targetView) targetView.classList.remove('hidden');
  if (targetTab) {
    targetTab.classList.add('active', 'border-b-2', 'border-amber-400', 'text-amber-300', 'bg-white/10');
    targetTab.classList.remove('text-white/80');
  }

  // Renderizar contenido según la vista
  if (moduloId === 'matriz') {
    renderFiltrosMatriz();
    renderMatrizAnual();
  } else if (moduloId === 'repositorio') {
    renderFiltrosRepositorio();
    renderRepositorioGlobal();
  } else if (moduloId === 'ficha') {
    if (AppState.establecimientoSeleccionado) {
      renderFichaEstablecimiento(AppState.establecimientoSeleccionado);
      renderPanelActividades(AppState.establecimientoSeleccionado);
    }
  }
}

// Cargar catálogo de 452 establecimientos desde datos_precargados.js
function cargarEstablecimientos() {
  let list = {};
  
  if (typeof PRELOADED_ESTABLECIMIENTOS !== 'undefined') {
    Object.keys(PRELOADED_ESTABLECIMIENTOS).forEach(key => {
      list[key] = { ...PRELOADED_ESTABLECIMIENTOS[key] };
    });
  }

  if (typeof PRELOADED_SURVEYS !== 'undefined') {
    Object.keys(PRELOADED_SURVEYS).forEach(key => {
      const survey = PRELOADED_SURVEYS[key];
      if (list[key]) {
        list[key] = { ...list[key], ...survey };
      } else {
        list[key] = { ...survey };
      }
    });
  }

  // Cargar superficies precargadas/guardadas localmente
  try {
    const rawSup = localStorage.getItem(STORAGE_KEYS.SUPERFICIES_DB);
    if (rawSup) {
      AppState.superficies = JSON.parse(rawSup);
    }
  } catch (e) {
    AppState.superficies = {};
  }

  Object.keys(list).forEach(id => {
    const est = list[id];
    est.id = id;
    est.organismo = (est.organismo || est.razonSocial || 'ORGANISMO PROVINCIAL').trim();
    est.nombreEstablecimiento = (est.nombreEstablecimiento || est.domicilio || 'Sede N° ' + (est.nroEstab || '')).trim();
    est.domicilio = (est.domicilio || est.direccion || 'Sin domicilio registrado').trim();
    est.localidad = (est.localidad || 'Entre Ríos').trim();
    est.nroEstab = (est.nroEstab || '').toString().trim();
    est.cuit = (est.cuit || '30-67119808-1').trim();

    // Asignar superficie y requerimiento de mediciones
    const supInfo = AppState.superficies[id] || (est.nroEstab ? AppState.superficies[est.nroEstab] : null);
    if (supInfo && supInfo.superficie) {
      est.superficie = supInfo.superficie;
      est.requiereMediciones = (Number(est.superficie) >= 1000);
    } else if (est.data && est.data.establecimiento && (est.data.establecimiento.supCubierta || est.data.establecimiento.supTotal)) {
      est.superficie = est.data.establecimiento.supCubierta || est.data.establecimiento.supTotal;
      est.requiereMediciones = (Number(est.superficie) >= 1000);
    } else {
      est.superficie = '';
      est.requiereMediciones = false;
    }
  });

  AppState.establecimientos = list;
}

function cargarLegajoLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LEGAJO_DB);
    if (raw) {
      AppState.actividadesRegistradas = JSON.parse(raw);
      // Auto-sanear: eliminar registros ficticios previos sin archivo real en Drive (p. ej. ACT_PRE_ sin URL)
      // y normalizar fechas invertidas (YYYY-DD-MM) en memoria local
      Object.keys(AppState.actividadesRegistradas).forEach(k => {
        if (Array.isArray(AppState.actividadesRegistradas[k])) {
          const estObj = AppState.establecimientos[k];
          AppState.actividadesRegistradas[k] = AppState.actividadesRegistradas[k].filter(a => {
            if (!a) return false;
            // Purgar registro de prueba CGE y registros desvinculados
            if (a.id === 'ACT_1793334882948' || (a.organismo && a.organismo.toString().toUpperCase() === 'CGE')) {
              return false;
            }
            // Purgar actividades asignadas erróneamente a sedes de organismos distintos
            if (estObj && a.organismo) {
              const estOrg = estObj.organismo || estObj.razonSocial || '';
              if (estOrg && !sonOrganismosCoincidentes(estOrg, a.organismo)) {
                return false;
              }
            }
            // Purgar registros mock autogenerados sin archivo en Drive
            if (a.id && String(a.id).startsWith('ACT_PRE_') && (!a.fileUrl || !String(a.fileUrl).trim().startsWith('http'))) {
              return false;
            }
            return true;
          });

          AppState.actividadesRegistradas[k].forEach(a => {
            if (a) {
              const fullDesc = `${a.tipoActividad || ''} ${a.fileName || ''} ${a.detalle || ''} ${a.observaciones || ''}`.toLowerCase();
              if (fullDesc.includes('iluminaci') || fullDesc.includes('ilum') || fullDesc.includes('lux') || fullDesc.includes('84/12')) {
                if (a.tipoActividad === 'informe_tecnico' || a.tipoActividad === 'informe' || a.tipoActividad === 'iluminacion') {
                  a.tipoActividad = 'medicion_iluminacion';
                }
              }
              if (a.fechaActividad) {
                const fNorm = convertirDdmmaaaAIso(a.fechaActividad);
                if (fNorm && fNorm !== a.fechaActividad) {
                  a.fechaActividad = fNorm;
                  const mInfo = parsearAnioMesCliente(fNorm);
                  a.monthKey = mInfo.key;
                  a.monthLabel = mInfo.label;
                }
              }
            }
          });
        }
      });
      // Guardar saneamiento en localStorage
      try {
        localStorage.setItem(STORAGE_KEYS.LEGAJO_DB, JSON.stringify(AppState.actividadesRegistradas));
      } catch(eSave) {}
    } else {
      AppState.actividadesRegistradas = {};
    }
  } catch (e) {
    console.error('Error cargando legajo local:', e);
    AppState.actividadesRegistradas = {};
  }

  try {
    const rawCustom = localStorage.getItem(STORAGE_KEYS.CUSTOM_ACTIVITIES);
    if (rawCustom) {
      AppState.customActivities = JSON.parse(rawCustom);
    }
  } catch (e) {
    AppState.customActivities = [];
  }
}

function guardarLegajoLocal() {
  try {
    localStorage.setItem(STORAGE_KEYS.LEGAJO_DB, JSON.stringify(AppState.actividadesRegistradas));
  } catch (e) {
    console.error('Error guardando legajo local:', e);
  }
  // Mantener los contadores de sedes por mes de los filtros siempre al día
  clearTimeout(window._refrescoSelectoresMesTimer);
  window._refrescoSelectoresMesTimer = setTimeout(() => {
    try { if (typeof actualizarSelectorMesesSedes === 'function') actualizarSelectorMesesSedes(); } catch (e) {}
    try { if (typeof actualizarSelectorMesesMatriz === 'function') actualizarSelectorMesesMatriz(); } catch (e) {}
    try { if (typeof actualizarChipSedesConGestion === 'function') actualizarChipSedesConGestion(); } catch (e) {}
  }, 50);
}

// ==================== CODIFICACIÓN DE ARCHIVOS ====================
function sanitizeText(text) {
  if (!text) return '';
  return text.toString()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // Eliminar acentos
    .replace(/[^a-zA-Z0-9_\-\.]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function obtenerAbreviaturaOrganismo(org) {
  const s = (org || '').toUpperCase();
  if (s.includes('POLICIA') || s.includes('JEFATURA')) return 'POL';
  if (s.includes('SALUD')) return 'SALUD';
  if (s.includes('GOBIERNO')) return 'GOB';
  if (s.includes('ATER') || s.includes('TRIBUTARIA')) return 'ATER';
  if (s.includes('UADER') || s.includes('UNIVERSIDAD')) return 'UADER';
  if (s.includes('JUBILACION')) return 'CJPER';
  if (s.includes('TRIBUNAL')) return 'TCER';
  if (s.includes('ALIMENTACION') || s.includes('ICAB')) return 'ICAB';
  if (s.includes('ENERGIA')) return 'ENERGIA';
  if (s.includes('PRODUCCION') || s.includes('URDINARRAIN')) return 'EPPE';
  return sanitizeText(s.substring(0, 8)).toUpperCase() || 'ORG';
}

function generarCodigoArchivo(org, nroEstab, actividadId, fecha, detalle, ext) {
  const orgAbbr = obtenerAbreviaturaOrganismo(org);
  let cleanNro = sanitizeText(nroEstab || '000');
  while (cleanNro.length < 3 && !isNaN(cleanNro)) cleanNro = '0' + cleanNro;

  const actInfo = CATALOGO_ACTIVIDADES[actividadId];
  const actCode = actInfo ? actInfo.codigo : sanitizeText(actividadId).toUpperCase();

  let fechaStr = '';
  if (fecha) {
    const s = String(fecha).trim();
    if (s.includes('/')) {
      const p = s.split('/');
      if (p.length >= 3) {
        fechaStr = `${p[2]}${p[1].padStart(2, '0')}${p[0].padStart(2, '0')}`;
      }
    } else if (s.includes('-')) {
      const p = s.split('-');
      if (p.length >= 3) {
        fechaStr = `${p[0]}${p[1].padStart(2, '0')}${p[2].padStart(2, '0')}`;
      }
    } else {
      fechaStr = s.replace(/[^0-9]/g, '');
    }
  }

  if (!fechaStr || fechaStr.length < 8) {
    const d = new Date();
    fechaStr = d.toISOString().slice(0, 10).replace(/-/g, '');
  }

  const cleanDet = sanitizeText(detalle || 'Informe');
  const cleanExt = (ext || 'pdf').replace(/^\./, '');

  return `${orgAbbr}_${cleanNro}_${actCode}_${fechaStr}_${cleanDet}.${cleanExt}`;
}

// Formatear cualquier fecha a DD/MM/AAAA
function formatearFechaDdmmaaa(fechaStr) {
  if (!fechaStr) return 'S/F';
  const iso = convertirDdmmaaaAIso(fechaStr);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const p = iso.split('-');
    return `${p[2]}/${p[1]}/${p[0]}`;
  }
  return String(fechaStr).trim();
}
window.formatearFechaDdmmaaa = formatearFechaDdmmaaa;

// Extraer año de cualquier cadena de fecha
function extraerAnioDeFecha(fechaStr) {
  if (!fechaStr) return '';
  const s = String(fechaStr).trim();
  const m4 = s.match(/\b(202[0-9]|203[0-9])\b/);
  if (m4) return m4[1];
  if (s.includes('-')) {
    const parts = s.split('-');
    if (parts[0].length === 4) return parts[0];
  }
  if (s.includes('/')) {
    const parts = s.split('/');
    if (parts.length === 3 && parts[2].length === 4) return parts[2];
  }
  const match = s.match(/(20\d\d)/);
  return match ? match[1] : '';
}
window.extraerAnioDeFecha = extraerAnioDeFecha;

function normalizarTipoActividad(str) {
  if (!str) return '';
  const s = String(str).toLowerCase().trim();

  // 1. Constancia de Visita (CV oficial firmado in situ)
  if (s === 'cv' || s === 'constancia_visita' || s.includes('_cv_') || s.startsWith('cv_') || /\bcv\b/.test(s) || (s.includes('constancia') && s.includes('visita')) || (s.includes('acta') && s.includes('visita')) || (s.includes('visita') && !s.includes('informe') && !s.includes('fotogr'))) {
    return 'constancia_visita';
  }

  // 2. RAR (Relevamiento de Agentes de Riesgo)
  if (s === 'rar' || s === 'confeccion_rar' || s.includes('_rar_') || /\b(?:confeccion_)?rar\b/i.test(s) || s.includes('agentes de riesgo') || s.includes('expuestos') || s.includes('relevamiento de agentes')) {
    return 'confeccion_rar';
  }

  // 3. RGRL (Relevamiento General de Riesgos Laborales)
  if (s === 'rgrl' || s === 'confeccion_rgrl' || s.includes('_rgrl_') || /\b(?:confeccion_)?rgrl\b/i.test(s) || s.includes('relevamiento general') || s.includes('anexo i')) {
    return 'confeccion_rgrl';
  }

  // 3b. SVCC (Sistema de Vigilancia y Control de Cancerígenos - Res. SRT 81/19)
  if (s === 'svcc' || s === 'vigilancia_svcc' || s.includes('_svcc_') || s.startsWith('svcc_') || /\bsvcc\b/i.test(s) || s.includes('cancerig') || s.includes('cancerígen') || s.includes('res. 81/19') || s.includes('res 81/19')) {
    return 'vigilancia_svcc';
  }

  // 4. Informe Fotográfico / Relevamiento Inicial (Evaluar antes de palabras sueltas como 'iluminación' para no capturar fotos de luces o desvíos edilicios)
  if (s === 'informe_fotografico' || s === 'informe_tecnico' || s.includes('informe fotografico') || s.includes('informe fotográfico') || s.includes('relevamiento fotografico') || s.includes('relevamiento fotográfico') || s.includes('reporte fotografico') || s.includes('reporte fotográfico') || s.includes('anexo fotografico') || s.includes('anexo fotográfico') || s.includes('relevamiento_inicial') || s.includes('relevamiento inicial') || s.includes('_foto_') || s.includes('registro fotografico') || s.includes('registro fotográfico')) {
    // Si explícitamente tiene código de medición técnica, no es informe fotográfico
    if (s.includes('_ilum_') || s.includes('protocolo de medicion de iluminacion') || s.includes('protocolo de medición de iluminación')) {
      return 'medicion_iluminacion';
    }
    return 'informe_tecnico';
  }

  // 5. Medición de Iluminación (Protocolo Res. 84/12)
  if (s === 'medicion_iluminacion' || s === 'ilum' || s.includes('_ilum_') || s.includes('protocolo de iluminaci') || s.includes('protocolo de medición de iluminación') || s.includes('protocolo de medicion de iluminacion') || (s.includes('84/12') && !s.includes('visita')) || s.includes('luxometro') || s.includes('luxómetro') || s === 'iluminacion' || s === 'iluminación') {
    return 'medicion_iluminacion';
  }

  // 6. Ruido (Protocolo Res. 85/12)
  if (s === 'medicion_ruido' || s === 'ruido' || s.includes('_ruido_') || s.includes('protocolo de ruido') || s.includes('85/12') || s.includes('sonometro') || s.includes('sonómetro') || s.includes('dosimetr')) {
    return 'medicion_ruido';
  }

  // 7. Puesta a Tierra (PAT - Protocolo Res. 900/15)
  if (s === 'medicion_pat' || s === 'pat' || s.includes('_pat_') || s.includes('puesta a tierra') || s.includes('telurimetr') || s.includes('telurímetr') || s.includes('900/15') || /\bpat\b/i.test(s)) {
    return 'medicion_pat';
  }

  // 8. Muestra de Agua (Toma in situ)
  if (s === 'muestra_agua' || s === 'agua_toma' || s === 'toma_muestra' || s.includes('_agua_toma_') || s.includes('_toma_agua_') || (s.includes('agua') && (s.includes('toma') || s.includes('muestra') || s.includes('cadena de custodia')))) {
    return 'muestra_agua';
  }

  // 9. Análisis de Agua (Protocolo Lab)
  if (s === 'analisis_agua' || s === 'agua_protocolo' || s === 'agua_lab' || s.includes('_agua_protocolo_') || s.includes('liaquim') || (s.includes('agua') && (s.includes('protocolo') || s.includes('analisis') || s.includes('análisis') || s.includes('laboratorio') || s.includes('bacteriol')))) {
    return 'analisis_agua';
  }

  // 10. Ergonomía
  if (s === 'res_886' || s === 'ergonomia' || s.includes('886') || s.includes('ergonom')) {
    return 'res_886';
  }

  // 11. Capacitaciones
  if (s === 'capacitaciones' || s === 'capacitacion' || s.includes('capacita')) {
    return 'capacitaciones';
  }

  // 12. Carga de Fuego y Extintores
  if (s === 'carga_fuego' || s.includes('carga_fuego') || s.includes('carga de fuego') || s.includes('extintor') || s.includes('potencial extintor')) {
    return 'carga_fuego';
  }

  // 13. Simulacro de Evacuación
  if (s === 'simulacro' || s.includes('evacuacion') || s.includes('evacuación') || s.includes('simulacro')) {
    return 'simulacro';
  }

  // 14. Informe general (cuando no encajó en ninguna categoría técnica específica)
  if (s === 'informe' || s === 'informe_tecnico' || s === 'inf' || s.includes('informe') || s.includes('fotograf') || s.includes('fotogr')) {
    return 'informe_tecnico';
  }

  // Coincidencia con clave directa o catálogo
  if (CATALOGO_ACTIVIDADES[s]) return s;
  for (const [key, val] of Object.entries(CATALOGO_ACTIVIDADES)) {
    if (s.includes(key) || s.includes(val.codigo.toLowerCase()) || s.includes(val.nombre.toLowerCase())) {
      return key;
    }
  }

  return s;
}
window.normalizarTipoActividad = normalizarTipoActividad;

/**
 * Obtiene todas las actividades pertenecientes a un establecimiento,
 * buscando por ID de sede, número de establecimiento o metadatos de sede.
 */
function normalizarTextoComparar(txt) {
  if (!txt) return '';
  return txt.toString().toLowerCase().trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}

function sonOrganismosCoincidentes(orgA, orgB) {
  const a = normalizarTextoComparar(orgA);
  const b = normalizarTextoComparar(orgB);
  if (!a || !b) return false;
  if (a === b) return true;
  // Abreviaturas comunes
  const abbrA = obtenerAbreviaturaOrganismo(orgA).toLowerCase();
  const abbrB = obtenerAbreviaturaOrganismo(orgB).toLowerCase();
  if (abbrA && abbrB && abbrA === abbrB && abbrA !== 'org') return true;
  return a.includes(b) || b.includes(a);
}

function obtenerActividadesDeSede(e) {
  if (!e) return [];
  const mapUnique = new Map();

  function agregarActividad(a) {
    if (!a) return;
    const aFechaIso = convertirDdmmaaaAIso(a.fechaActividad) || a.fechaActividad;
    if (aFechaIso && aFechaIso !== a.fechaActividad) {
      a.fechaActividad = aFechaIso;
      const mI = parsearAnioMesCliente(aFechaIso);
      a.monthKey = mI.key;
      a.monthLabel = mI.label;
    }
    const key = (a.id && String(a.id).trim()) 
      ? String(a.id).trim() 
      : (a.fileName ? String(a.fileName).trim() : `${normalizarTipoActividad(a.tipoActividad)}_${aFechaIso}`);
    if (!mapUnique.has(key)) {
      mapUnique.set(key, a);
    }
  }

  const sId = (e.id || '').trim();
  const sOrg = (e.organismo || e.razonSocial || '').trim();
  const sNro = (e.nroEstab || '').toString().trim();
  const sNom = (e.nombreEstablecimiento || '').trim();

  // 1. Por ID directo de la sede (solo si coincide con esta sede y organismo)
  if (sId && AppState.actividadesRegistradas[sId]) {
    const actsDirect = AppState.actividadesRegistradas[sId];
    if (Array.isArray(actsDirect)) {
      actsDirect.forEach(a => {
        if (!a) return;
        const aOrg = (a.organismo || (a.establecimiento && a.establecimiento.organismo) || '').trim();
        if (aOrg && sOrg && !sonOrganismosCoincidentes(sOrg, aOrg)) {
          return; // Prevenir arrastre de actividades cruzadas de otro organismo
        }
        agregarActividad(a);
      });
    }
  }

  // 2. Búsqueda en el resto del almacén EXIGIENDO coincidencia estricta de Organismo
  Object.entries(AppState.actividadesRegistradas).forEach(([key, list]) => {
    if (key === sId || !Array.isArray(list)) return;
    list.forEach(a => {
      if (!a) return;
      const aOrg = (a.organismo || (a.establecimiento && a.establecimiento.organismo) || '').trim();
      const aNro = (a.nroEstab || (a.establecimiento && a.establecimiento.nroEstab) || '').toString().trim();
      const aId = (a.estId || (a.establecimiento && a.establecimiento.id) || '').trim();
      const aNom = (a.nombreEstablecimiento || (a.establecimiento && a.establecimiento.nombreEstablecimiento) || '').trim();

      // Regla de oro: El organismo debe coincidir obligatoriamente
      if (!sonOrganismosCoincidentes(sOrg, aOrg)) {
        return;
      }

      // Dentro del mismo organismo, verificar si pertenece a esta sede específica
      if (sId && aId && sId === aId) {
        agregarActividad(a);
      } else if (aId && sId && aId !== sId && AppState.establecimientos[aId]) {
        // El registro ya está asignado a otra sede concreta: no arrastrarlo por coincidencia de N°
        return;
      } else if (sNro && aNro && sNro === aNro) {
        agregarActividad(a);
      } else if (!sNro && sNom && aNom && normalizarTextoComparar(sNom) === normalizarTextoComparar(aNom)) {
        agregarActividad(a);
      }
    });
  });

  const listaActs = Array.from(mapUnique.values());
  listaActs.sort((a, b) => {
    const isoA = convertirDdmmaaaAIso(a.fechaActividad || a.fecha || '') || '1970-01-01';
    const isoB = convertirDdmmaaaAIso(b.fechaActividad || b.fecha || '') || '1970-01-01';
    if (isoA !== isoB) return isoA.localeCompare(isoB);
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
  return listaActs;
}
window.obtenerActividadesDeSede = obtenerActividadesDeSede;

function obtenerEstablecimientoDesdeChecklistDB(id, nroEstab) {
  try {
    if (!window._cachedEstablecimientosDB) {
      const raw = localStorage.getItem('hys_establecimientos_db');
      window._cachedEstablecimientosDB = raw ? JSON.parse(raw) : {};
    }
    const db = window._cachedEstablecimientosDB;
    if (id && db[id]) return db[id];
    if (nroEstab) {
      const cleanNro = String(nroEstab).trim();
      for (const key of Object.keys(db)) {
        if (db[key] && String(db[key].nroEstab).trim() === cleanNro) return db[key];
      }
    }
  } catch(e) {}
  return null;
}

// ==================== VISTA 1: FICHA & CARGA POR SEDE ====================

function renderFiltrosOrganismos() {
  const select = document.getElementById('filtro-organismo');
  if (!select) return;

  const orgs = new Set();
  Object.values(AppState.establecimientos).forEach(e => {
    if (e.organismo) orgs.add(e.organismo);
  });

  const sortedOrgs = Array.from(orgs).sort();
  select.innerHTML = '<option value="">Todos los Organismos (' + sortedOrgs.length + ')</option>';
  sortedOrgs.forEach(org => {
    const opt = document.createElement('option');
    opt.value = org;
    opt.textContent = org;
    select.appendChild(opt);
  });
}

function renderFiltrosLocalidades() {
  const select = document.getElementById('filtro-localidad');
  if (!select) return;

  const locs = new Set();
  Object.values(AppState.establecimientos).forEach(e => {
    if (e.localidad && e.localidad !== 'Entre Ríos') locs.add(e.localidad);
  });

  const sortedLocs = Array.from(locs).sort();
  select.innerHTML = '<option value="">Todas las Localidades (' + sortedLocs.length + ')</option>';
  sortedLocs.forEach(loc => {
    const opt = document.createElement('option');
    opt.value = loc;
    opt.textContent = loc;
    select.appendChild(opt);
  });
}

function renderListaEstablecimientos() {
  const container = document.getElementById('lista-establecimientos');
  const tbody = document.getElementById('tabla-sedes-body');
  const counterSpan = document.getElementById('contador-establecimientos');
  const counterMaqueta = document.getElementById('sedes-tabla-contador');

  if (!container && !tbody) return;

  const textFilter = (AppState.filtroTexto || '').toLowerCase().trim();
  const orgFilter = AppState.filtroOrganismo;
  const locFilter = AppState.filtroLocalidad;
  const supFilter = AppState.filtroSuperficie;

  const filtered = Object.values(AppState.establecimientos).filter(e => {
    if (orgFilter && e.organismo !== orgFilter && !sonOrganismosCoincidentes(e.organismo, orgFilter)) return false;
    if (locFilter && e.localidad !== locFilter) return false;
    if (textFilter) {
      const match = (e.organismo && e.organismo.toLowerCase().includes(textFilter)) ||
                    (e.nombreEstablecimiento && e.nombreEstablecimiento.toLowerCase().includes(textFilter)) ||
                    (e.domicilio && e.domicilio.toLowerCase().includes(textFilter)) ||
                    (e.localidad && e.localidad.toLowerCase().includes(textFilter)) ||
                    (e.nroEstab && String(e.nroEstab).toLowerCase().includes(textFilter)) ||
                    (e.cuit && e.cuit.includes(textFilter));
      if (!match) return false;
    }

    // Filtro por Estado de Actividad (Todos / Con actividad >= 1 / Sin actividad 0)
    const estadoFiltro = AppState.filtroEstadoActividad || (AppState.filtroSoloConActividad ? 'con_actividad' : 'todos');
    if (estadoFiltro === 'con_actividad') {
      const acts = obtenerActividadesDeSede(e);
      const tieneActividad = (acts && acts.length > 0) || Boolean(e.data);
      if (!tieneActividad) return false;
    } else if (estadoFiltro === 'sin_actividad') {
      const acts = obtenerActividadesDeSede(e);
      const tieneActividad = (acts && acts.length > 0) || Boolean(e.data);
      if (tieneActividad) return false;
    }

    // Filtro por rango de superficie
    if (supFilter) {
      const supNum = Number(e.superficie);
      if (supFilter === 'mas_1000' && !(supNum >= 1000)) return false;
      if (supFilter === 'menor_1000' && !(supNum > 0 && supNum < 1000)) return false;
      if (supFilter === 'sin_dato' && supNum > 0) return false;
    }

    // Filtro por mes de visita o actividad técnica (estricto por año y mes)
    if (AppState.filtroMes && AppState.filtroMes !== 'todos') {
      const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
      const acts = obtenerActividadesDeSede(e);
      const targetMes = parseInt(AppState.filtroMes, 10);
      const tieneEnMes = acts.some(a => {
        if (!a || !a.fechaActividad) return false;
        if (anioFiltro !== 'todos') {
          const aAnio = extraerAnioDeFecha(a.fechaActividad);
          if (aAnio && aAnio !== anioFiltro) return false;
        }
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        return mInfo && mInfo.mes === targetMes;
      });
      if (!tieneEnMes) return false;
    }

    // Filtros por chips de tareas faltantes (evaluados en el período activo)
    if (AppState.filtrosFaltantes && AppState.filtrosFaltantes.size > 0) {
      const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
      const targetMes = (AppState.filtroMes && AppState.filtroMes !== 'todos') ? parseInt(AppState.filtroMes, 10) : null;
      const acts = obtenerActividadesDeSede(e);
      const actsPeriodo = acts.filter(a => {
        if (!a || !a.fechaActividad) return false;
        if (anioFiltro !== 'todos') {
          const aAnio = extraerAnioDeFecha(a.fechaActividad);
          if (aAnio && aAnio !== anioFiltro) return false;
        }
        if (targetMes !== null) {
          const mInfo = parsearAnioMesCliente(a.fechaActividad);
          if (!mInfo || mInfo.mes !== targetMes) return false;
        }
        return true;
      });
      const actsTipos = new Set(actsPeriodo.map(a => normalizarTipoActividad(a.tipoActividad)));
      const tieneRgrlData = (targetMes === null) ? !!e.data : false;
      for (const faltante of AppState.filtrosFaltantes) {
        if (faltante === 'pat' && actsTipos.has('medicion_pat')) return false;
        if (faltante === 'ruido' && actsTipos.has('medicion_ruido')) return false;
        if (faltante === 'ilum' && actsTipos.has('medicion_iluminacion')) return false;
        if (faltante === 'rgrl' && (actsTipos.has('confeccion_rgrl') || tieneRgrlData)) return false;
        if (faltante === 'rar' && actsTipos.has('confeccion_rar')) return false;
        if (faltante === 'visita' && actsTipos.has('constancia_visita')) return false;
        if (faltante === 'informe' && actsTipos.has('informe_tecnico')) return false;
        if (faltante === 'agua' && (actsTipos.has('analisis_agua') || actsTipos.has('muestra_agua'))) return false;
      }
    }

    return true;
  });

  const totalSedes = Object.keys(AppState.establecimientos).length;
  if (counterSpan) {
    counterSpan.textContent = `Mostrando ${filtered.length} de ${totalSedes} sedes`;
  }
  if (counterMaqueta) {
    counterMaqueta.innerHTML = `${filtered.length} de ${totalSedes} sedes · ✓ presente &nbsp; ✗ falta &nbsp; — no corresponde`;
  }
  actualizarChipSedesConGestion();
  renderChipsFiltrosActivos();

  // Renderizar en la tabla de la nueva interfaz si existe
  if (tbody) {
    renderizarTablaSedesMaqueta(filtered, tbody);
  }

  // Auto-selección cuando el filtro de búsqueda coincide con un único establecimiento
  if (filtered.length === 1 && textFilter && textFilter.length >= 1) {
    if (!AppState.establecimientoSeleccionado || AppState.establecimientoSeleccionado.id !== filtered[0].id) {
      seleccionarEstablecimiento(filtered[0].id);
    }
  }

  // Renderizar en lista de tarjetas anterior si existe
  if (container) {
    container.innerHTML = '';
    if (filtered.length === 0) {
      container.innerHTML = '<div class="p-6 text-center text-slate-400 text-sm">No se encontraron establecimientos coincidentes.</div>';
    } else {
      const selectedId = AppState.establecimientoSeleccionado ? AppState.establecimientoSeleccionado.id : null;
      filtered.forEach(e => {
        const acts = obtenerActividadesDeSede(e);
        const countDocs = acts.filter(a => a.fileUrl || a.fileName).length;
        const isSelected = e.id === selectedId;

        const div = document.createElement('div');
        div.className = `est-card-item ${isSelected ? 'active' : ''}`;
        div.onclick = () => seleccionarEstablecimiento(e.id);

        div.innerHTML = `
          <div class="flex items-start justify-between gap-2">
            <div class="font-semibold text-xs text-blue-900 tracking-tight leading-snug">
              ${e.nroEstab ? `<span class="bg-blue-100 text-blue-800 text-[10px] font-bold px-1.5 py-0.5 rounded mr-1">#${e.nroEstab}</span>` : ''}
              ${escapeHtml(e.nombreEstablecimiento)}
            </div>
            ${countDocs > 0 ? `<span class="badge-doc text-[10px]"><i class="fa-solid fa-folder"></i> ${countDocs}</span>` : ''}
          </div>
          <div class="text-[11px] text-slate-500 mt-1 truncate">
            <i class="fa-solid fa-building text-[10px] text-slate-400 mr-1"></i>${escapeHtml(e.organismo)}
          </div>
          <div class="text-[11px] text-slate-500 truncate">
            <i class="fa-solid fa-location-dot text-[10px] text-slate-400 mr-1"></i>${escapeHtml(e.domicilio)} (${escapeHtml(e.localidad)})
          </div>
        `;
        container.appendChild(div);
      });
    }
  }

  // Actualizar también las tarjetas KPI superiores
  actualizarKPIsPlanMaqueta();
}
window.renderListaEstablecimientos = renderListaEstablecimientos;

function seleccionarEstablecimiento(estId) {
  const est = AppState.establecimientos[estId];
  if (!est) return;

  AppState.establecimientoSeleccionado = est;
  localStorage.setItem(STORAGE_KEYS.CURRENT_EST_ID, estId);
  abrirPanelFichaSede();

  // Actualizar fila activa en la tabla
  document.querySelectorAll('tr.sede-row').forEach(tr => {
    if (tr.dataset.estId === estId) {
      tr.classList.add('sel');
    } else {
      tr.classList.remove('sel');
    }
  });

  // Actualizar selección en lista de tarjetas anterior si existe
  document.querySelectorAll('.est-card-item').forEach(el => {
    el.classList.remove('active', 'border-blue-600', 'bg-blue-50/70');
  });

  renderFichaEstablecimiento(est);
  actualizarFichaLateralMaqueta(est);
  renderPanelActividades(est);
}

function deseleccionarEstablecimiento() {
  AppState.establecimientoSeleccionado = null;
  try {
    localStorage.removeItem(STORAGE_KEYS.CURRENT_EST_ID);
  } catch(e) {}

  document.querySelectorAll('.est-card-item').forEach(el => {
    el.classList.remove('active', 'border-blue-600', 'bg-blue-50/70');
  });

  const headerCard = document.getElementById('ficha-header');
  if (headerCard) {
    headerCard.innerHTML = `
      <div class="p-8 text-center bg-slate-50 border-2 border-dashed border-slate-200 rounded-xl">
        <div class="w-14 h-14 rounded-2xl bg-blue-100 text-blue-900 mx-auto flex items-center justify-center text-2xl mb-3 shadow-xs">
          <i class="fa-solid fa-building-circle-check"></i>
        </div>
        <h3 class="text-base font-bold text-slate-800">Ningún establecimiento seleccionado</h3>
        <p class="text-xs text-slate-500 mt-1 max-w-md mx-auto">
          Seleccioná un establecimiento del directorio de la izquierda para ver su legajo, registrar visitas, mediciones y subir documentos técnicos.
        </p>
      </div>
    `;
  }

  const grid = document.getElementById('grid-actividades');
  if (grid) grid.innerHTML = '';

  const tablaGrilla = document.getElementById('tabla-actividades-grilla-container');
  if (tablaGrilla) {
    tablaGrilla.innerHTML = '';
    tablaGrilla.classList.add('hidden');
  }

  const contActividades = document.getElementById('contenedor-actividades-sede');
  if (contActividades) contActividades.classList.add('hidden');
}
window.deseleccionarEstablecimiento = deseleccionarEstablecimiento;

function renderFichaEstablecimiento(est) {
  const headerCard = document.getElementById('ficha-header');
  if (!headerCard) return;

  const acts = obtenerActividadesDeSede(est);
  const countDocs = acts.filter(a => a.fileUrl || a.fileName).length;
  const countRealizadas = acts.length;

  headerCard.innerHTML = `
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div>
        <div class="flex flex-wrap items-center gap-2 mb-1">
          <span class="bg-blue-900 text-white font-bold text-xs px-2.5 py-0.5 rounded-full">
            Establecimiento N° ${est.nroEstab || 'S/N'}
          </span>
          <span class="bg-slate-200 text-slate-700 font-medium text-xs px-2.5 py-0.5 rounded-full">
            CUIT: ${est.cuit || '30-67119808-1'}
          </span>
          <span class="bg-emerald-100 text-emerald-800 font-medium text-xs px-2.5 py-0.5 rounded-full">
            IAPSER ART
          </span>
        </div>
        <h2 class="text-xl font-bold text-slate-900 leading-snug">
          ${escapeHtml(est.nombreEstablecimiento)}
        </h2>
        <div class="text-sm text-slate-600 mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span><i class="fa-solid fa-building text-slate-400 mr-1.5"></i><strong>Organismo:</strong> ${escapeHtml(est.organismo)}</span>
          <span><i class="fa-solid fa-location-dot text-slate-400 mr-1.5"></i><strong>Domicilio:</strong> ${escapeHtml(est.domicilio)}, ${escapeHtml(est.localidad)}</span>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        <button onclick="abrirChecklistRGRL('${est.id}')" class="btn-primary text-xs flex items-center gap-2 shadow-sm">
          <i class="fa-solid fa-clipboard-check"></i>
          <span>Abrir Checklist RGRL</span>
        </button>
        <a id="ficha-btn-carpeta-drive" href="#" target="_blank" onclick="abrirCarpetaEstablecimientoActual(event)" class="px-2.5 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-300 text-teal-900 text-xs font-semibold flex items-center gap-1.5 transition text-decoration-none cursor-pointer" title="Abrir carpeta general de esta sede en Google Drive (Organismo > Sede)">
          <i class="fa-solid fa-folder-open text-teal-700"></i>
          <span>Carpeta Sede Drive</span>
        </a>
        <button onclick="abrirModalCarpetasMensuales()" class="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center gap-1.5 transition" title="Ver carpetas mensuales en Drive">
          <i class="fa-solid fa-folder-open text-amber-700"></i>
          <span>Carpetas Mensuales</span>
        </button>
        <button onclick="sincronizarConSheets()" class="btn-secondary text-xs flex items-center gap-2" title="Sincronizar historial con Google Sheets">
          <i class="fa-solid fa-arrows-rotate ${AppState.estaSincronizando ? 'fa-spin' : ''}"></i>
          <span>Sincronizar</span>
        </button>
        <a href="https://docs.google.com/spreadsheets/d/1-eQvCHv3LB6C2ydjY_fXwWEY67e5vbE4GNWIBKSrMfE/edit?gid=540097411#gid=540097411" target="_blank" class="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-semibold flex items-center gap-1.5 transition" title="Abrir Archivo Base en Google Sheets">
          <i class="fa-solid fa-file-excel text-emerald-700"></i>
          <span>Archivo Base</span>
        </a>
        <button type="button" onclick="deseleccionarEstablecimiento()" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-700 text-xs font-bold border border-slate-300 hover:border-rose-300 flex items-center gap-1.5 transition cursor-pointer" title="Salir de este establecimiento y limpiar la vista">
          <i class="fa-solid fa-arrow-right-from-bracket"></i>
          <span>Salir</span>
        </button>
      </div>
    </div>

    <!-- Barra de métricas del establecimiento -->
    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-4 pt-4 border-t border-slate-200/80">
      <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
        <div class="text-[11px] font-medium text-slate-500 uppercase">Actividades Registradas</div>
        <div class="text-lg font-bold text-blue-900">${countRealizadas}</div>
      </div>
      <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
        <div class="text-[11px] font-medium text-slate-500 uppercase">Archivos en Drive</div>
        <div class="text-lg font-bold text-emerald-700">${countDocs}</div>
      </div>
      <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
        <div class="text-[11px] font-medium text-slate-500 uppercase">Estado General</div>
        <div class="text-sm font-bold text-slate-700 mt-0.5">
          ${countRealizadas > 3 ? '<span class="text-emerald-600">● En cumplimiento</span>' : (countRealizadas > 0 ? '<span class="text-amber-600">● En proceso</span>' : '<span class="text-slate-400">● Sin iniciar</span>')}
        </div>
      </div>
      <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
        <div class="text-[11px] font-medium text-slate-500 uppercase">Última Visita</div>
        <div class="text-sm font-semibold text-slate-800 mt-0.5">
          ${obtenerUltimaFechaVisita(acts)}
        </div>
      </div>
      <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center flex flex-col justify-between">
        <div class="text-[10px] font-bold text-purple-900 uppercase flex items-center justify-center gap-1">
          <i class="fa-solid fa-ruler-combined text-purple-600"></i> Superficie
        </div>
        <div class="text-sm font-black text-slate-900 mt-0.5">
          ${est.superficie ? `${est.superficie} m²` : '<span class="text-amber-700 text-xs font-bold">Sin dato</span>'}
        </div>
        <div class="mt-1 flex items-center justify-center gap-1.5">
          <button onclick="abrirModalEditarSuperficie('${est.id}')" class="text-[10px] font-extrabold text-blue-700 hover:text-blue-900 underline" title="Editar superficie de este establecimiento">
            ${est.superficie ? 'Editar m²' : '+ Cargar m²'}
          </button>
          ${Number(est.superficie) >= 1000 ? '<span class="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-purple-100 text-purple-800" title="Requiere mediciones obligatorias (PAT, Ruido, Ilum)">⚡ >1000 m²</span>' : ''}
        </div>
      </div>
    </div>
    ${(() => {
      const numSup = Number(est.superficie);
      if (numSup >= 1000) {
        const tienePAT = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_pat');
        const tieneRuido = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_ruido');
        const tieneIlum = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_iluminacion');
        const todasCompletas = tienePAT && tieneRuido && tieneIlum;

        return `
          <div class="mt-3 p-3 rounded-xl border ${todasCompletas ? 'bg-emerald-50 border-emerald-300 text-emerald-950' : 'bg-amber-50 border-amber-300 text-amber-950'} text-xs flex flex-wrap items-center justify-between gap-2 shadow-xs">
            <div class="flex items-center gap-2">
              <i class="fa-solid ${todasCompletas ? 'fa-circle-check text-emerald-600' : 'fa-triangle-exclamation text-amber-600'} text-base"></i>
              <div>
                <strong>Establecimiento con ${numSup} m² (&gt;1.000 m²):</strong> Requiere mediciones técnicas de HyS obligatorias por normativa.
              </div>
            </div>
            <div class="flex items-center gap-2 font-bold text-[11px]">
              <span class="px-2 py-0.5 rounded-full ${tienePAT ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-red-100 text-red-800 border border-red-200'}">PAT: ${tienePAT ? '✓ Realizada' : 'Pendiente'}</span>
              <span class="px-2 py-0.5 rounded-full ${tieneRuido ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-red-100 text-red-800 border border-red-200'}">Ruido: ${tieneRuido ? '✓ Realizada' : 'Pendiente'}</span>
              <span class="px-2 py-0.5 rounded-full ${tieneIlum ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-red-100 text-red-800 border border-red-200'}">Ilum: ${tieneIlum ? '✓ Realizada' : 'Pendiente'}</span>
            </div>
          </div>
        `;
      }
      return '';
    })()}
  `;
}

function obtenerUltimaFechaVisita(acts) {
  if (!acts || acts.length === 0) return 'Sin registros';
  const dates = acts.map(a => convertirDdmmaaaAIso(a.fechaActividad) || a.fechaActividad).filter(f => !!f);
  if (dates.length === 0) return 'Sin fecha';
  dates.sort((a, b) => {
    const isoA = convertirDdmmaaaAIso(a) || a;
    const isoB = convertirDdmmaaaAIso(b) || b;
    return (isoB || '').localeCompare(isoA || '');
  });
  return formatearFechaDdmmaaa(dates[0]) || dates[0];
}
window.obtenerUltimaFechaVisita = obtenerUltimaFechaVisita;

function cambiarModoVistaActividades(modo) {
  AppState.vistaActividadesModo = modo;
  try {
    localStorage.setItem('hys_vista_actividades_modo', modo);
  } catch(e) {}
  if (AppState.establecimientoSeleccionado) {
    renderPanelActividades(AppState.establecimientoSeleccionado);
  }
}
window.cambiarModoVistaActividades = cambiarModoVistaActividades;

function buscarActividadDuplicada(estId, tipoActividad, fecha) {
  const est = AppState.establecimientos[estId];
  if (!est) return null;
  const acts = obtenerActividadesDeSede(est);
  const tipoNorm = normalizarTipoActividad(tipoActividad);
  const fechaIso = fecha ? (convertirDdmmaaaAIso(fecha).split('T')[0]) : '';
  if (!fechaIso) return null;

  return acts.find(a => {
    const aTipoNorm = normalizarTipoActividad(a.tipoActividad);
    const aFecha = a.fechaActividad ? (convertirDdmmaaaAIso(a.fechaActividad).split('T')[0]) : '';
    return aTipoNorm === tipoNorm && aFecha === fechaIso;
  });
}
window.buscarActividadDuplicada = buscarActividadDuplicada;

function renderPanelActividades(est) {
  const contActividades = document.getElementById('contenedor-actividades-sede');
  if (contActividades) contActividades.classList.remove('hidden');

  const controls = document.getElementById('actividades-header-controls');
  if (controls) controls.classList.remove('hidden');

  const btnCards = document.getElementById('btn-vista-cards');
  const btnGrilla = document.getElementById('btn-vista-grilla');
  const modo = AppState.vistaActividadesModo || 'cards';

  if (modo === 'grilla') {
    if (btnGrilla) btnGrilla.className = 'px-2.5 py-1 font-bold rounded-md transition flex items-center gap-1 bg-white text-blue-900 shadow-2xs';
    if (btnCards) btnCards.className = 'px-2.5 py-1 font-semibold rounded-md transition flex items-center gap-1 text-slate-600 hover:text-slate-900';
  } else {
    if (btnCards) btnCards.className = 'px-2.5 py-1 font-bold rounded-md transition flex items-center gap-1 bg-white text-blue-900 shadow-2xs';
    if (btnGrilla) btnGrilla.className = 'px-2.5 py-1 font-semibold rounded-md transition flex items-center gap-1 text-slate-600 hover:text-slate-900';
  }

  const actsEst = obtenerActividadesDeSede(est);
  const gridContainer = document.getElementById('grid-actividades');
  const tablaContainer = document.getElementById('tabla-actividades-grilla-container');

  if (modo === 'grilla') {
    if (gridContainer) gridContainer.classList.add('hidden');
    if (tablaContainer) {
      tablaContainer.classList.remove('hidden');
      renderGrillaActividades(est, actsEst, tablaContainer);
    }
  } else {
    if (tablaContainer) tablaContainer.classList.add('hidden');
    if (gridContainer) {
      gridContainer.classList.remove('hidden');
      renderCardsActividades(est, actsEst, gridContainer);
    }
  }
}

function renderCardsActividades(est, actsEst, grid) {
  grid.innerHTML = '';

  Object.values(CATALOGO_ACTIVIDADES).forEach(cat => {
    const card = crearTarjetaActividad(cat, est, actsEst);
    grid.appendChild(card);
  });

  AppState.customActivities.forEach(custom => {
    const card = crearTarjetaActividad({
      id: custom.id,
      codigo: sanitizeText(custom.nombre).toUpperCase(),
      nombre: custom.nombre,
      subtitulo: custom.subtitulo || 'Actividad adicional personalizada',
      icono: '📌',
      color: '#475569',
      permiteMultiples: true
    }, est, actsEst);
    grid.appendChild(card);
  });

  // Tarjeta: Subida Rápida General por Establecimiento (con OCR)
  const quickUploadCard = document.createElement('div');
  quickUploadCard.className = 'activity-card-quick-upload flex flex-col items-center justify-center p-6 border-2 border-dashed border-amber-400 bg-amber-50/40 hover:bg-amber-100/70 hover:border-amber-600 rounded-xl cursor-pointer transition text-center text-amber-900 shadow-xs group';
  quickUploadCard.onclick = () => abrirModalSubidaRapida(est.id);
  quickUploadCard.innerHTML = `
    <div class="w-11 h-11 rounded-full bg-amber-200 text-amber-800 flex items-center justify-center text-xl mb-2 group-hover:scale-110 transition shadow-2xs">
      <i class="fa-solid fa-cloud-arrow-up"></i>
    </div>
    <div class="font-extrabold text-xs text-amber-950">Subida Rápida (OCR)</div>
    <div class="text-[11px] text-amber-800/90 mt-0.5">Elegí el archivo y detecta fecha y tipo</div>
  `;
  grid.appendChild(quickUploadCard);

  const addCard = document.createElement('div');
  addCard.className = 'activity-card-add flex flex-col items-center justify-center p-6 border-2 border-dashed border-slate-300 rounded-xl hover:border-blue-500 hover:bg-blue-50/50 cursor-pointer transition text-center text-slate-500 hover:text-blue-700';
  addCard.onclick = () => abrirModalNuevaActividadPersonalizada();
  addCard.innerHTML = `
    <i class="fa-solid fa-plus-circle text-2xl mb-2"></i>
    <div class="font-bold text-xs">Nueva Actividad</div>
    <div class="text-[11px] text-slate-400">Dar de alta otro tipo de actividad técnica</div>
  `;
  grid.appendChild(addCard);
}

function renderGrillaActividades(est, actsEst, container) {
  if (!container) return;
  container.innerHTML = '';

  const categorias = [
    ...Object.values(CATALOGO_ACTIVIDADES),
    ...AppState.customActivities.map(custom => ({
      id: custom.id,
      codigo: sanitizeText(custom.nombre).toUpperCase(),
      nombre: custom.nombre,
      subtitulo: custom.subtitulo || 'Actividad adicional personalizada',
      icono: '📌',
      color: '#475569',
      permiteMultiples: true
    }))
  ];

  let tbodyRowsHtml = '';

  categorias.forEach(cat => {
    const registros = actsEst.filter(a => {
      const actNorm = normalizarTipoActividad(a.tipoActividad);
      return actNorm === cat.id || a.tipoActividad === cat.id;
    });

    // Ordenar de más antiguo a más reciente (el último elemento siempre será el de FECHA MÁS NUEVA)
    registros.sort((a, b) => {
      const isoA = convertirDdmmaaaAIso(a.fechaActividad || a.fecha || '') || '1970-01-01';
      const isoB = convertirDdmmaaaAIso(b.fechaActividad || b.fecha || '') || '1970-01-01';
      if (isoA !== isoB) return isoA.localeCompare(isoB);
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

    const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
    const esFiltroMes = (AppState.filtroMes && AppState.filtroMes !== 'todos');
    const mesFiltroNum = esFiltroMes ? parseInt(AppState.filtroMes, 10) : null;
    const mesFiltroLabel = (esFiltroMes && mesFiltroNum >= 1 && mesFiltroNum <= 12) ? MESES_NOMBRES[mesFiltroNum - 1] : '';

    const registrosEnMes = esFiltroMes ? registros.filter(a => {
      if (!a || !a.fechaActividad) return false;
      if (anioFiltro !== 'todos') {
        const aAnio = extraerAnioDeFecha(a.fechaActividad);
        if (aAnio && aAnio !== anioFiltro) return false;
      }
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      return mInfo && mInfo.mes === mesFiltroNum;
    }) : registros;

    const tieneRegistros = registros.length > 0;
    const tieneEnMes = registrosEnMes.length > 0;
    const ultimoRegistro = esFiltroMes 
      ? (tieneEnMes ? registrosEnMes[registrosEnMes.length - 1] : (tieneRegistros ? registros[registros.length - 1] : null))
      : (tieneRegistros ? registros[registros.length - 1] : null);

    const tieneArchivoReal = Boolean(ultimoRegistro && ultimoRegistro.fileUrl && String(ultimoRegistro.fileUrl).trim().startsWith('http'));
    const fileUrlFinal = (tieneArchivoReal && (!esFiltroMes || tieneEnMes)) ? String(ultimoRegistro.fileUrl).trim() : '';

    let estadoTexto = 'Pendiente';
    let estadoBadgeHtml = '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200"><i class="fa-regular fa-clock"></i> Pendiente</span>';

    if (esFiltroMes) {
      if (tieneEnMes) {
        if (cat.id === 'muestra_agua') {
          const tieneAnalisis = actsEst.some(a => normalizarTipoActividad(a.tipoActividad) === 'analisis_agua');
          estadoTexto = tieneAnalisis ? 'Completo en mes' : 'En Análisis';
          estadoBadgeHtml = tieneAnalisis 
            ? '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300"><i class="fa-solid fa-circle-check"></i> Completo (mes)</span>'
            : '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300"><i class="fa-solid fa-hourglass-half"></i> En Análisis</span>';
        } else if (ultimoRegistro.estadoActividad === 'No Apto' || ultimoRegistro.estadoActividad === 'Vencido') {
          estadoTexto = ultimoRegistro.estadoActividad;
          estadoBadgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(estadoTexto)}</span>`;
        } else {
          estadoTexto = ultimoRegistro.estadoActividad || 'Completado en mes';
          estadoBadgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300"><i class="fa-solid fa-circle-check"></i> ${escapeHtml(estadoTexto)}</span>`;
        }
      } else {
        estadoTexto = `Sin reg. en ${mesFiltroLabel || 'mes'}`;
        estadoBadgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-500 border border-slate-200"><i class="fa-regular fa-circle-xmark"></i> Sin reg. en mes</span>`;
      }
    } else {
      if (tieneRegistros) {
        if (cat.id === 'muestra_agua') {
          const tieneAnalisis = actsEst.some(a => normalizarTipoActividad(a.tipoActividad) === 'analisis_agua');
          if (tieneAnalisis) {
            estadoTexto = 'Muestra + Lab. Completo';
            estadoBadgeHtml = '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300"><i class="fa-solid fa-circle-check"></i> Completo</span>';
          } else {
            estadoTexto = 'Muestra tomada (Espera Lab.)';
            estadoBadgeHtml = '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300"><i class="fa-solid fa-hourglass-half"></i> En Análisis</span>';
          }
        } else if (ultimoRegistro.estadoActividad === 'No Apto' || ultimoRegistro.estadoActividad === 'Vencido') {
          estadoTexto = ultimoRegistro.estadoActividad;
          estadoBadgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(estadoTexto)}</span>`;
        } else {
          estadoTexto = ultimoRegistro.estadoActividad || 'Completado';
          estadoBadgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300"><i class="fa-solid fa-circle-check"></i> ${escapeHtml(estadoTexto)}</span>`;
        }
      }
    }

    let fechaFmt = '<span class="text-slate-400 italic">Sin fecha</span>';
    if (esFiltroMes) {
      if (tieneEnMes && ultimoRegistro && ultimoRegistro.fechaActividad) {
        fechaFmt = `<span class="text-emerald-900 font-bold">${formatearFechaDdmmaaa(ultimoRegistro.fechaActividad)}</span>`;
      } else if (tieneRegistros && ultimoRegistro && ultimoRegistro.fechaActividad) {
        fechaFmt = `<span class="text-slate-400 text-[10.5px]" title="Histórico archivado fuera del mes consultado"><i class="fa-solid fa-clock-rotate-left mr-1"></i>Histórico: ${formatearFechaDdmmaaa(ultimoRegistro.fechaActividad)}</span>`;
      }
    } else if (ultimoRegistro && ultimoRegistro.fechaActividad) {
      fechaFmt = formatearFechaDdmmaaa(ultimoRegistro.fechaActividad);
    }

    let archivoHtml = '<span class="text-xs text-slate-400 flex items-center gap-1"><i class="fa-regular fa-file"></i> Sin archivo</span>';
    if (tieneArchivoReal && (!esFiltroMes || tieneEnMes)) {
      const nomArchivo = ultimoRegistro.fileName || 'documento.pdf';
      archivoHtml = `
        <a href="${fileUrlFinal}" target="_blank" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition max-w-[220px] truncate" title="Abrir y ver archivo PDF en Google Drive: ${escapeHtml(nomArchivo)}">
          <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
          <span class="truncate">${escapeHtml(nomArchivo)}</span>
        </a>
      `;
    } else if (ultimoRegistro && ultimoRegistro.fileName) {
      const obsSinLink = ultimoRegistro.observaciones ? String(ultimoRegistro.observaciones).trim() : '';
      archivoHtml = `
        <div class="flex flex-col gap-0.5 max-w-[260px]">
          <span class="inline-flex items-center gap-1 text-xs text-slate-600 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 truncate" title="${escapeHtml(obsSinLink || 'Registro archivado sin enlace directo al PDF')}">
            <i class="fa-solid ${obsSinLink ? 'fa-link-slash text-amber-600' : 'fa-file-pdf text-slate-400'}"></i>
            <span class="truncate">${escapeHtml(ultimoRegistro.fileName || (obsSinLink ? 'En doc. consolidado' : 'Sin archivo'))}</span>
          </span>
          ${obsSinLink ? `<span class="text-[10px] text-amber-800 leading-tight" title="${escapeHtml(obsSinLink)}"><i class="fa-regular fa-comment-dots mr-0.5"></i>${escapeHtml(obsSinLink)}</span>` : ''}
        </div>
      `;
    }

    tbodyRowsHtml += `
      <tr class="hover:bg-blue-50/40 transition border-b border-slate-100">
        <td class="p-3 pl-4">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-lg flex items-center justify-center text-sm shadow-2xs shrink-0" style="background-color: ${cat.color}18; color: ${cat.color};">
              ${cat.icono}
            </div>
            <div>
              <div class="font-bold text-xs text-slate-900">${escapeHtml(cat.nombre)}</div>
              <div class="text-[10px] text-slate-500">${escapeHtml(cat.subtitulo)}</div>
            </div>
          </div>
        </td>
        <td class="p-3 text-center">
          <span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
            ${cat.codigo}
          </span>
        </td>
        <td class="p-3 text-center">
          ${estadoBadgeHtml}
        </td>
        <td class="p-3 text-center text-xs font-semibold text-slate-700">
          ${fechaFmt}
        </td>
        <td class="p-3">
          ${archivoHtml}
        </td>
        <td class="p-3 pr-4 text-right">
          <div class="flex items-center justify-end gap-1.5">
            <button type="button" onclick="abrirModalRegistrarActividad('${cat.id}')" class="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1 shadow-2xs transition cursor-pointer" title="Subir o actualizar documento para esta actividad">
              <i class="fa-solid fa-cloud-arrow-up"></i>
              <span>Subir</span>
            </button>
            ${tieneRegistros ? `
              <button type="button" onclick="abrirModalDocumentosActividad('${cat.id}')" class="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer" title="Ver historial de documentos (${registros.length})">
                <i class="fa-solid fa-folder-open"></i> (${registros.length})
              </button>
            ` : ''}
          </div>
        </td>
      </tr>
    `;
  });

  container.innerHTML = `
    <table class="w-full text-left border-collapse">
      <thead>
        <tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
          <th class="p-3 pl-4">Tipo de Actividad / Documento</th>
          <th class="p-3 text-center w-24">Código</th>
          <th class="p-3 text-center w-36">Estado</th>
          <th class="p-3 text-center w-32">Última Fecha</th>
          <th class="p-3 min-w-[200px]">Documento Guardado</th>
          <th class="p-3 pr-4 text-right w-44">Acciones</th>
        </tr>
      </thead>
      <tbody>
        ${tbodyRowsHtml}
      </tbody>
    </table>
  `;
}

function crearTarjetaActividad(cat, est, actsEst) {
  const filtroMesActual = AppState.filtroMes || 'todos';
  const esFiltroMes = filtroMesActual !== 'todos';
  let descMesFiltro = '';
  if (esFiltroMes) {
    const fObj = AppState.mesesDisponibles ? AppState.mesesDisponibles.find(m => m.key === filtroMesActual) : null;
    descMesFiltro = fObj ? fObj.label : `Mes ${filtroMesActual}`;
  }

  const registros = actsEst.filter(a => {
    const actNorm = normalizarTipoActividad(a.tipoActividad);
    return actNorm === cat.id || a.tipoActividad === cat.id;
  });

  // Ordenar de más antiguo a más reciente (el último elemento siempre será el de FECHA MÁS NUEVA)
  registros.sort((a, b) => {
    const isoA = convertirDdmmaaaAIso(a.fechaActividad || a.fecha || '') || '1970-01-01';
    const isoB = convertirDdmmaaaAIso(b.fechaActividad || b.fecha || '') || '1970-01-01';
    if (isoA !== isoB) return isoA.localeCompare(isoB);
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  const registrosEnMes = esFiltroMes ? registros.filter(a => {
    const fInfo = extraerInfoFecha(a.fechaActividad || a.fecha);
    if (!fInfo) return false;
    if (filtroMesActual.includes('-')) {
      return fInfo.periodoKey === filtroMesActual;
    }
    return fInfo.codMes === filtroMesActual && fInfo.año === 2026;
  }) : registros;

  const tieneEnMes = registrosEnMes.length > 0;
  const tieneRegistros = registros.length > 0;
  // El registro a destacar: si se filtra mes y hay registros en el mes, usar el último de ese mes; si no, el último histórico
  const ultimoRegistro = (esFiltroMes && tieneEnMes) ? registrosEnMes[registrosEnMes.length - 1] : (tieneRegistros ? registros[registros.length - 1] : null);
  const fileUrlValida = Boolean(ultimoRegistro && ultimoRegistro.fileUrl && String(ultimoRegistro.fileUrl).trim().startsWith('http'));
  const fileUrlFinal = fileUrlValida ? String(ultimoRegistro.fileUrl).trim() : '';
  const tieneArchivo = Boolean(fileUrlFinal || (ultimoRegistro && ultimoRegistro.fileName));

  let estadoTexto = 'Pendiente';
  let estadoClase = 'badge-pendiente';

  if (esFiltroMes) {
    if (tieneEnMes) {
      if (cat.id === 'muestra_agua') {
        const tieneAnalisis = actsEst.some(a => normalizarTipoActividad(a.tipoActividad) === 'analisis_agua');
        estadoTexto = tieneAnalisis ? 'Muestra + Lab. Completo' : 'Muestra tomada (Espera Lab.)';
        estadoClase = tieneAnalisis ? 'badge-completo' : 'badge-proceso';
      } else if (ultimoRegistro && (ultimoRegistro.estadoActividad === 'No Apto' || ultimoRegistro.estadoActividad === 'Vencido')) {
        estadoTexto = ultimoRegistro.estadoActividad;
        estadoClase = 'badge-alerta';
      } else {
        estadoTexto = (ultimoRegistro && ultimoRegistro.estadoActividad) || 'Completado';
        estadoClase = 'badge-completo';
      }
    } else if (tieneRegistros) {
      estadoTexto = `Sin reg. en ${descMesFiltro || 'mes'}`;
      estadoClase = 'badge-pendiente';
    } else {
      estadoTexto = 'Sin actividad';
      estadoClase = 'badge-pendiente';
    }
  } else {
    if (tieneRegistros) {
      if (cat.id === 'muestra_agua') {
        const tieneAnalisis = actsEst.some(a => normalizarTipoActividad(a.tipoActividad) === 'analisis_agua');
        if (tieneAnalisis) {
          estadoTexto = 'Muestra + Lab. Completo';
          estadoClase = 'badge-completo';
        } else {
          estadoTexto = 'Muestra tomada (Espera Lab.)';
          estadoClase = 'badge-proceso';
        }
      } else if (ultimoRegistro.estadoActividad === 'No Apto' || ultimoRegistro.estadoActividad === 'Vencido') {
        estadoTexto = ultimoRegistro.estadoActividad;
        estadoClase = 'badge-alerta';
      } else {
        estadoTexto = ultimoRegistro.estadoActividad || 'Completado';
        estadoClase = 'badge-completo';
      }
    }
  }

  const card = document.createElement('div');
  card.className = 'activity-card bg-white p-4 rounded-xl border border-slate-200/90 shadow-sm hover:shadow transition flex flex-col justify-between';

  card.innerHTML = `
    <div>
      <div class="flex items-start justify-between gap-2 mb-2">
        <div class="flex items-center gap-2.5">
          <div class="w-9 h-9 rounded-lg flex items-center justify-center text-lg shadow-sm" style="background-color: ${cat.color}15; color: ${cat.color};">
            ${cat.icono}
          </div>
          <div>
            <h4 class="font-bold text-sm text-slate-900 leading-tight">${escapeHtml(cat.nombre)}</h4>
            <div class="text-[10px] text-slate-400 font-mono tracking-tight">${cat.codigo}</div>
          </div>
        </div>
        <span class="${estadoClase} text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
          ${estadoTexto}
        </span>
      </div>

      <p class="text-[11px] text-slate-500 line-clamp-2 mb-3">
        ${escapeHtml(cat.subtitulo)}
      </p>

      ${tieneRegistros ? `
        <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200/70 text-xs text-slate-700 space-y-1 mb-3">
          <div class="flex justify-between items-center text-[11px]">
            <span class="text-slate-500"><i class="fa-regular fa-calendar mr-1"></i>${esFiltroMes && !tieneEnMes ? 'Fecha histórica:' : 'Última fecha:'}</span>
            <strong class="${esFiltroMes && !tieneEnMes ? 'text-slate-500 font-normal italic' : 'text-slate-900'}">${formatearFechaDdmmaaa(ultimoRegistro.fechaActividad)}${esFiltroMes && !tieneEnMes ? ' (Fuera de mes)' : ''}</strong>
          </div>
          ${ultimoRegistro.detalle ? `
            <div class="text-[11px] text-slate-600 truncate" title="${escapeHtml(ultimoRegistro.detalle)}">
              <span class="text-slate-400">Detalle:</span> ${escapeHtml(ultimoRegistro.detalle)}
            </div>
          ` : ''}

          ${ultimoRegistro.observaciones ? `
            <div class="text-[11px] ${!fileUrlFinal ? 'text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1' : 'text-slate-600'}" title="${escapeHtml(ultimoRegistro.observaciones)}">
              <i class="fa-regular fa-comment-dots mr-1 ${!fileUrlFinal ? 'text-amber-600' : 'text-slate-400'}"></i><strong>Obs.:</strong> ${escapeHtml(ultimoRegistro.observaciones)}
            </div>
          ` : ''}

          ${tieneArchivo ? `
            <div class="mt-2 pt-2 border-t border-slate-200/70">
              <div class="flex items-center justify-between gap-2 p-1.5 px-2 bg-white rounded-lg border border-slate-200 hover:border-emerald-400 transition shadow-2xs">
                <div class="flex items-center gap-2 overflow-hidden flex-1 min-w-0">
                  <i class="fa-solid fa-file-pdf text-red-600 text-sm shrink-0"></i>
                  <div class="overflow-hidden min-w-0">
                    <div class="text-[11px] font-mono font-bold text-slate-800 truncate" title="${escapeHtml(ultimoRegistro.fileName || 'Documento adjunto')}">
                      ${escapeHtml(ultimoRegistro.fileName || 'Documento adjunto')}
                    </div>
                  </div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  ${fileUrlFinal ? `
                    <a href="${fileUrlFinal}" target="_blank" onclick="event.stopPropagation()" class="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] flex items-center gap-1 shrink-0 transition shadow-2xs" title="Abrir y ver documento en Google Drive">
                      <i class="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
                      <span>Ver Archivo</span>
                    </a>
                  ` : `
                    <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold text-[9.5px] border border-slate-200" title="Registro archivado sin enlace directo al PDF">
                      <i class="fa-solid fa-file-circle-xmark text-slate-400"></i> Sin archivo
                    </span>
                    <button onclick="event.stopPropagation(); abrirModalSubirArchivoParaRegistro('${ultimoRegistro.id}', '${est.id}', '${cat.id}')" class="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold text-[10px] flex items-center gap-1 shrink-0 transition shadow-2xs" title="Subir archivo a Google Drive">
                      <i class="fa-solid fa-cloud-arrow-up text-[9px]"></i>
                      <span>Subir</span>
                    </button>
                  `}
                  ${ultimoRegistro && ultimoRegistro.monthFolderUrl && String(ultimoRegistro.monthFolderUrl).trim().startsWith('http') ? `
                    <a href="${String(ultimoRegistro.monthFolderUrl).trim()}" target="_blank" onclick="event.stopPropagation()" class="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[10px] flex items-center gap-1 shrink-0 transition border border-slate-200" title="Abrir carpeta mensual de Drive">
                      <i class="fa-solid fa-folder-open text-[9px] text-amber-500"></i>
                    </a>
                  ` : ''}
                  <button onclick="event.stopPropagation(); abrirModalDocumentosActividad('${cat.id}')" class="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[10px] flex items-center gap-1 shrink-0 transition" title="Ver detalles del documento">
                    <i class="fa-solid fa-circle-info text-[9px]"></i>
                    <span>Ver</span>
                  </button>
                  <button onclick="event.stopPropagation(); eliminarDocumentoActividad('${ultimoRegistro.id}', '${est.id}')" class="p-1 px-1.5 rounded bg-red-50 hover:bg-red-100 text-red-600 hover:text-red-700 border border-red-200 text-[10px] transition shrink-0" title="Eliminar documento y limpiar registro">
                    <i class="fa-solid fa-trash-can"></i>
                  </button>
                </div>
              </div>
            </div>
          ` : ''}

          ${cat.permiteMultiples && registros.length > 1 ? `
            <div class="flex items-center justify-between text-[11px] font-semibold text-purple-700 pt-1 border-t border-slate-200/50 mt-1">
              <span><i class="fa-solid fa-layer-group mr-1"></i>${registros.length} registros cargados</span>
              <button onclick="event.stopPropagation(); abrirModalDocumentosActividad('${cat.id}')" class="text-[11px] text-purple-800 hover:text-purple-950 font-bold underline">
                Ver todos (${registros.length})
              </button>
            </div>
          ` : ''}
        </div>
      ` : `
        <div class="bg-slate-50/60 p-2.5 rounded-lg border border-dashed border-slate-200 text-center text-[11px] text-slate-400 mb-3">
          Sin registros para este establecimiento
        </div>
      `}
    </div>

    <div class="flex items-center gap-2 pt-2 border-t border-slate-100">
      ${tieneArchivo ? `
        ${registros.length > 1 ? `
          <button onclick="abrirModalDocumentosActividad('${cat.id}')" class="btn-action flex-1 text-center py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-bold text-xs transition flex items-center justify-center gap-1.5 shadow-xs" title="Ver los ${registros.length} documentos subidos">
            <i class="fa-solid fa-folder-open text-white"></i>
            <span>Ver Documentos (${registros.length})</span>
          </button>
        ` : `
          ${fileUrlFinal ? `
            <a href="${fileUrlFinal}" target="_blank" class="btn-action flex-1 text-center py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-bold text-xs transition flex items-center justify-center gap-1.5 shadow-xs" title="Ver documento subido en Google Drive">
              <i class="fa-solid fa-eye text-white"></i>
              <span>Ver Documento</span>
            </a>
          ` : `
            <button onclick="abrirModalDocumentosActividad('${cat.id}')" class="btn-action flex-1 text-center py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-bold text-xs transition flex items-center justify-center gap-1.5 shadow-xs" title="Ver detalles del documento">
              <i class="fa-solid fa-eye text-white"></i>
              <span>Ver Documento</span>
            </button>
          `}
          <button onclick="eliminarDocumentoActividad('${ultimoRegistro.id}', '${est.id}')" class="btn-action px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded font-semibold text-xs transition flex items-center gap-1 shrink-0" title="Eliminar documento y limpiar registro">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        `}
        <button onclick="abrirModalRegistrarActividad('${cat.id}')" class="btn-action px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded font-semibold text-xs transition flex items-center gap-1" title="${cat.permiteMultiples ? 'Subir otro documento para esta actividad' : 'Reemplazar o volver a subir documento'}">
          <i class="fa-solid ${cat.permiteMultiples ? 'fa-plus' : 'fa-cloud-arrow-up'}"></i>
          <span>${cat.permiteMultiples ? 'Nuevo' : 'Subir'}</span>
        </button>
      ` : `
        <button onclick="abrirModalRegistrarActividad('${cat.id}')" class="btn-action flex-1 text-center py-1.5 px-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded font-semibold text-xs transition flex items-center justify-center gap-1.5 shadow-xs">
          <i class="fa-solid fa-cloud-arrow-up"></i>
          <span>Registrar / Subir</span>
        </button>
      `}

      ${cat.esChecklist ? `
        <button onclick="abrirChecklistRGRL('${est.id}')" class="btn-action px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs transition" title="Ir al Checklist interactivo RGRL">
          <i class="fa-solid fa-arrow-up-right-from-square"></i>
        </button>
      ` : ''}
    </div>
  `;

  return card;
}

function abrirModalDocumentosActividad(catId) {
  const est = AppState.establecimientoSeleccionado;
  if (!est) return;

  const cat = CATALOGO_ACTIVIDADES[catId] || {
    id: catId,
    nombre: catId,
    icono: '📄',
    codigo: 'DOC'
  };

  const modal = document.getElementById('modal-historial-actividad');
  if (!modal) return;

  const catNorm = normalizarTipoActividad(catId);
  const acts = obtenerActividadesDeSede(est).filter(a => a.tipoActividad === catId || normalizarTipoActividad(a.tipoActividad) === catNorm);

  document.getElementById('modal-hist-icono').innerHTML = cat.icono || '📄';
  document.getElementById('modal-hist-titulo').textContent = `Documentos: ${cat.nombre}`;
  document.getElementById('modal-hist-subtitulo').textContent = `${est.nombreEstablecimiento} (N° ${est.nroEstab || 'S/N'})`;
  document.getElementById('modal-hist-contador').textContent = `${acts.length} documento(s) registrado(s)`;

  const btnNuevo = document.getElementById('modal-hist-btn-nuevo');
  if (btnNuevo) {
    btnNuevo.onclick = () => {
      cerrarModal('modal-historial-actividad');
      abrirModalRegistrarActividad(catId);
    };
  }

  const container = document.getElementById('modal-hist-lista');
  if (!container) return;
  container.innerHTML = '';

  const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
  const esFiltroMes = (AppState.filtroMes && AppState.filtroMes !== 'todos');
  const mesFiltroNum = esFiltroMes ? parseInt(AppState.filtroMes, 10) : null;
  const mesFiltroLabel = (esFiltroMes && mesFiltroNum >= 1 && mesFiltroNum <= 12) ? MESES_NOMBRES[mesFiltroNum - 1] : '';

  if (acts.length === 0) {
    container.innerHTML = `
      <div class="p-8 text-center bg-white rounded-xl border border-dashed border-slate-300 text-slate-400 text-xs">
        No hay documentos subidos para esta actividad en este establecimiento.
      </div>
    `;
  } else {
    // Si hay un mes activo consultado, mostrar aviso si los documentos pertenecen a otras fechas
    if (esFiltroMes) {
      const tieneEnMesConsultado = acts.some(a => {
        if (!a || !a.fechaActividad) return false;
        const aAnio = extraerAnioDeFecha(a.fechaActividad);
        const aInfo = parsearAnioMesCliente(a.fechaActividad);
        return (anioFiltro === 'todos' || aAnio === anioFiltro) && (aInfo && aInfo.mes === mesFiltroNum);
      });
      if (!tieneEnMesConsultado) {
        const infoBanner = document.createElement('div');
        infoBanner.style.cssText = 'padding:10px 14px;background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid #F59E0B;border-radius:2px;font-size:11.5px;color:#334155;margin-bottom:10px;line-height:1.4;';
        infoBanner.innerHTML = `
          <div style="font-weight:700;color:#B45309;display:flex;align-items:center;gap:6px;">
            <i class="fa-solid fa-circle-info"></i> Sin actuaciones en el mes consultado (${mesFiltroLabel} ${anioFiltro})
          </div>
          <div style="margin-top:2px;font-size:11px;">
            Los registros a continuación corresponden a relevamientos históricos previos archivados en el legajo de la sede.
          </div>
        `;
        container.appendChild(infoBanner);
      }
    }

    // Mostrar estrictamente del más reciente al más antiguo
    const sortedActsDesc = [...acts].sort((a, b) => {
      const isoA = convertirDdmmaaaAIso(a.fechaActividad || a.fecha || '') || '1970-01-01';
      const isoB = convertirDdmmaaaAIso(b.fechaActividad || b.fecha || '') || '1970-01-01';
      if (isoA !== isoB) return isoB.localeCompare(isoA); // Más nuevo primero
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
    sortedActsDesc.forEach((act) => {
      const fAct = act.fechaActividad || 'S/F';
      const mInfo = parsearAnioMesCliente(fAct);
      const mFUrl = act.monthFolderUrl || (AppState.carpetasMensuales[mInfo.key] ? AppState.carpetasMensuales[mInfo.key].url : '');
      const fileUrl = (act.fileUrl && String(act.fileUrl).trim().startsWith('http')) ? String(act.fileUrl).trim() : '';

      let badgePeriodoHtml = '';
      if (esFiltroMes && act.fechaActividad) {
        const aAnio = extraerAnioDeFecha(act.fechaActividad);
        const aInfo = parsearAnioMesCliente(act.fechaActividad);
        const coincideMes = (anioFiltro === 'todos' || aAnio === anioFiltro) && (aInfo && aInfo.mes === mesFiltroNum);
        if (coincideMes) {
          badgePeriodoHtml = `<span style="font-size:9.5px;font-weight:700;background:#E3EDEF;color:#0F4C5C;border:1px solid #C9D6DA;padding:1px 6px;border-radius:2px;"><i class="fa-solid fa-check"></i> Mes Consultado</span>`;
        } else {
          badgePeriodoHtml = `<span style="font-size:9.5px;font-weight:600;background:#F8FAFC;color:#64748B;border:1px solid #E2E8F0;padding:1px 6px;border-radius:2px;"><i class="fa-solid fa-clock-rotate-left"></i> Histórico</span>`;
        }
      }

      const card = document.createElement('div');
      card.className = 'bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs hover:border-slate-300 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3';
      card.style.cssText = 'background:#fff;border:1px solid var(--border-table, #D5D8D3);padding:12px 14px;border-radius:2px;display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;';
      card.innerHTML = `
        <div class="space-y-1 flex-1 min-w-0" style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:0;">
          <div class="flex items-center gap-2" style="display:flex;align-items:center;gap:8px;font-size:12px;flex-wrap:wrap;">
            <span style="font-size:10px;font-weight:700;background:var(--primary-light, #E3EDEF);color:var(--primary, #0F4C5C);padding:2px 6px;border-radius:2px;">
              ${escapeHtml(act.estadoActividad || 'Completado')}
            </span>
            ${badgePeriodoHtml}
            <span style="font-weight:600;font-family:var(--font-mono, monospace);">
              <i class="fa-regular fa-calendar" style="color:var(--text-muted);margin-right:4px;"></i>${formatearFechaDdmmaaa(fAct)}
            </span>
            ${act.preventor ? `<span style="color:var(--text-muted);font-size:11px;"><i class="fa-solid fa-user-shield" style="margin-right:3px;"></i>${escapeHtml(act.preventor)}</span>` : ''}
          </div>

          ${act.detalle ? `
            <div style="font-size:12px;color:var(--text-main);">
              <span style="color:var(--text-muted);">Detalle:</span> ${escapeHtml(act.detalle)}
            </div>
          ` : ''}

          <div class="m" style="font-size:11px;font-weight:600;color:var(--primary, #0F4C5C);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            <i class="fa-solid fa-file-pdf" style="color:var(--alert, #A8470A);margin-right:4px;"></i>
            <span title="${escapeHtml(act.fileName || 'Documento')}">${escapeHtml(act.fileName || 'Documento sin nombre')}</span>
          </div>

          ${act.observaciones ? `
            <div style="font-size:11px;color:var(--text-muted);font-style:italic;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(act.observaciones)}">
              ${escapeHtml(act.observaciones)}
            </div>
          ` : ''}
        </div>

        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          ${fileUrl ? `
            <a href="${fileUrl}" target="_blank" style="background:var(--primary, #0F4C5C);color:#fff;font-weight:600;font-size:11px;padding:5px 10px;border-radius:2px;text-decoration:none;display:inline-flex;align-items:center;gap:4px;" title="Abrir y ver archivo PDF en Google Drive">
              <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9px;"></i>
              <span>Ver Archivo</span>
            </a>
          ` : `
            <span style="background:#F1F5F9;color:#64748B;border:1px solid #CBD5E1;font-size:11px;padding:4px 8px;border-radius:2px;font-weight:500;" title="No se cargó un enlace directo a archivo PDF para este registro">
              <i class="fa-solid fa-file-circle-xmark" style="margin-right:3px;"></i>Sin archivo digital
            </span>
          `}
          ${mFUrl ? `
            <a href="${mFUrl}" target="_blank" style="background:#fff;border:1px solid var(--border-control, #B9BEB8);color:var(--text-main);font-size:11px;padding:5px 8px;border-radius:2px;text-decoration:none;display:inline-flex;align-items:center;gap:4px;" title="Abrir carpeta mensual de Drive">
              <i class="fa-solid fa-folder-open" style="color:var(--primary, #0F4C5C);"></i>
              <span>Carpeta Mes</span>
            </a>
          ` : ''}
          <button type="button" onclick="editarFechaActividad('${act.id}', '${est.id}')" style="background:#fff;border:1px solid var(--border-control, #B9BEB8);color:var(--text-main);font-size:11px;padding:5px 8px;border-radius:2px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Cambiar la fecha de este documento">
            <i class="fa-solid fa-calendar-pen"></i>
            <span>Editar fecha</span>
          </button>
          <button type="button" onclick="eliminarDocumentoActividad('${act.id}', '${est.id}')" style="background:#fff;border:1px solid #F87171;color:#DC2626;font-size:11px;padding:5px 8px;border-radius:2px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Eliminar este documento y registro">
            <i class="fa-solid fa-trash-can"></i>
            <span>Eliminar</span>
          </button>
        </div>
      `;
      container.appendChild(card);
    });
  }

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}

/**
 * Elimina un documento y limpia su registro del establecimiento y vistas.
 * Envía notificación al backend Google Apps Script para enviarlo a la papelera en Drive
 * y borrar la fila de la hoja de cálculo 'Legajo_Actividades_Archivos'.
 */
async function eliminarDocumentoActividad(regId, estId, skipConfirm = false) {
  if (!regId) return;

  if (!skipConfirm) {
    const confirmacion = confirm('¿Estás seguro de que deseas eliminar este documento y limpiar su registro?\n\nEsta acción removerá el registro del establecimiento y enviará el archivo a la papelera de Drive.');
    if (!confirmacion) return;
  }

  // 1. Localizar el registro y establecimiento correspondiente
  let targetEstId = estId;
  let targetItem = null;

  if (targetEstId && AppState.actividadesRegistradas[targetEstId]) {
    targetItem = AppState.actividadesRegistradas[targetEstId].find(a => 
      a.id === regId || (a.fileId && a.fileId === regId) || (a.fileName && a.fileName === regId)
    );
  }

  if (!targetItem) {
    for (const [eId, acts] of Object.entries(AppState.actividadesRegistradas)) {
      const found = acts.find(a => 
        a.id === regId || (a.fileId && a.fileId === regId) || (a.fileName && a.fileName === regId)
      );
      if (found) {
        targetItem = found;
        targetEstId = eId;
        break;
      }
    }
  }

  if (!targetItem) {
    mostrarToast('⚠️ No se encontró el registro para eliminar.');
    return;
  }

  // 2. Limpiar el registro del estado local y persistir
  // Se quita de TODAS las sedes del almacén (varias sedes comparten N° y organismo, y el mismo
  // registro puede estar duplicado bajo distintas claves, lo que lo mantenía visible en el modal)
  Object.keys(AppState.actividadesRegistradas).forEach(k => {
    if (!Array.isArray(AppState.actividadesRegistradas[k])) return;
    AppState.actividadesRegistradas[k] = AppState.actividadesRegistradas[k].filter(a => {
      if (!a) return false;
      if (a === targetItem) return false;
      if (a.id && (a.id === regId || a.id === targetItem.id)) return false;
      if (targetItem.fileId && a.fileId === targetItem.fileId) return false;
      return true;
    });
  });
  guardarLegajoLocal();

  // 3. Actualizar vistas locales de inmediato
  const estActual = AppState.establecimientoSeleccionado;
  if (estActual && estActual.id === targetEstId) {
    renderPanelActividades(estActual);
    actualizarIndicadorLegajo(targetEstId);
    actualizarProgresoGeneral();
  } else if (AppState.establecimientos[targetEstId]) {
    actualizarIndicadorLegajo(targetEstId);
    actualizarProgresoGeneral();
  }

  // Si el modal de historial de actividades está abierto para esta actividad, actualizarlo
  const modalHist = document.getElementById('modal-historial-actividad');
  if (modalHist && !modalHist.classList.contains('hidden')) {
    if (estActual && estActual.id === targetEstId) {
      abrirModalDocumentosActividad(targetItem.tipoActividad);
    } else {
      cerrarModal('modal-historial-actividad');
    }
  }

  renderRepositorioGlobal(false);
  renderMatrizAnual();
  renderDashboard();

  mostrarToast(`🗑️ Documento "${targetItem.fileName || 'adjunto'}" y registro eliminados.`);

  // 4. Sincronizar eliminación en Google Apps Script (Drive papelera + Sheet fila)
  const webhookUrl = getWebhookUrl();
  if (webhookUrl && !webhookUrl.includes('TU_WEBHOOK_URL_AQUI')) {
    const estObj = AppState.establecimientos[targetEstId] || {};
    try {
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          tipoOperacion: 'eliminar_actividad_documento',
          registroId: targetItem.id || regId,
          fileId: targetItem.fileId || '',
          fileName: targetItem.fileName || '',
          establecimiento: estObj.nombreEstablecimiento || '',
          nroEstab: estObj.nroEstab || '',
          tipoActividad: targetItem.tipoActividad || ''
        })
      }).then(r => r.json()).then(res => {
        if (res && res.status === 'success') {
          console.log('✅ Eliminación sincronizada en Google Sheets y Drive:', res);
          if (res.rowDeleted === false) {
            mostrarToast('⚠️ Se quitó localmente, pero no se encontró la fila en Google Sheets.');
          }
        } else {
          mostrarToast('⚠️ El servidor no confirmó la eliminación. Reintentá o sincronizá.');
        }
      }).catch(err => {
        console.warn('Aviso sincronización remota eliminación:', err);
        mostrarToast('⚠️ No se pudo sincronizar la eliminación con Google Sheets.');
      });
    } catch (errPost) {
      console.warn('Error al solicitar eliminación remota:', errPost);
    }
  }
}
window.eliminarDocumentoActividad = eliminarDocumentoActividad;

function refrescarVistasTrasCambioActividad() {
  const estActual = AppState.establecimientoSeleccionado;
  if (estActual) {
    try { renderPanelActividades(estActual); } catch (e) {}
    try { actualizarIndicadorLegajo(estActual.id); } catch (e) {}
  }
  try { actualizarProgresoGeneral(); } catch (e) {}
  try { renderRepositorioGlobal(false); } catch (e) {}
  try { renderMatrizAnual(); } catch (e) {}
  try { renderDashboard(); } catch (e) {}
}

/**
 * Cambia la fecha de un documento/actividad ya registrado (local + Google Sheets).
 * nuevaFechaIso opcional: si no se pasa, se pide por prompt (dd/mm/aaaa).
 */
async function editarFechaActividad(regId, estId, nuevaFechaIso, silencioso = false) {
  if (!regId) return false;

  let item = null;
  Object.values(AppState.actividadesRegistradas || {}).some(list => {
    if (!Array.isArray(list)) return false;
    item = list.find(a => a && (a.id === regId || (a.fileId && a.fileId === regId) || (a.fileName && a.fileName === regId))) || null;
    return !!item;
  });
  if (!item) {
    mostrarToast('⚠️ No se encontró el registro para editar.');
    return false;
  }

  if (!nuevaFechaIso) {
    const seguir = confirm('⚠️ Aviso: al cambiar la fecha, el archivo NO se moverá de carpeta en Google Drive.\n\nSolo se actualiza la fecha del registro (y la matriz). El archivo seguirá en la carpeta donde se subió.\n\n¿Querés continuar?');
    if (!seguir) return false;
    const actual = formatearFechaDdmmaaa(item.fechaActividad);
    const entrada = prompt('Nueva fecha del documento (dd/mm/aaaa):', actual === 'S/F' ? '' : actual);
    if (entrada === null) return false;
    const m = String(entrada).trim().match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (!m || +m[1] < 1 || +m[1] > 31 || +m[2] < 1 || +m[2] > 12) {
      mostrarToast('⚠️ Fecha inválida. Usá el formato dd/mm/aaaa.');
      return false;
    }
    nuevaFechaIso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  const mInfo = parsearAnioMesCliente(nuevaFechaIso);
  const idRef = item.id;
  const fileIdRef = item.fileId;
  const fileNameRef = item.fileName;

  // Actualizar todas las copias del mismo registro (puede estar bajo varias sedes)
  Object.values(AppState.actividadesRegistradas).forEach(list => {
    if (!Array.isArray(list)) return;
    list.forEach(a => {
      if (!a) return;
      if ((idRef && a.id === idRef) || (fileIdRef && a.fileId === fileIdRef)) {
        a.fechaActividad = nuevaFechaIso;
        a.monthKey = mInfo.key;
        a.monthLabel = mInfo.label;
        if (AppState.carpetasMensuales[mInfo.key] && AppState.carpetasMensuales[mInfo.key].url) {
          a.monthFolderUrl = AppState.carpetasMensuales[mInfo.key].url;
        }
      }
    });
  });
  guardarLegajoLocal();

  const modalHist = document.getElementById('modal-historial-actividad');
  if (modalHist && !modalHist.classList.contains('hidden') && item.tipoActividad) {
    abrirModalDocumentosActividad(item.tipoActividad);
  }
  refrescarVistasTrasCambioActividad();
  if (!silencioso) mostrarToast(`📅 Fecha actualizada a ${formatearFechaDdmmaaa(nuevaFechaIso)}.`);

  const webhookUrl = getWebhookUrl();
  if (webhookUrl && !webhookUrl.includes('TU_WEBHOOK_URL_AQUI')) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          tipoOperacion: 'editar_fecha_actividad',
          registroId: idRef || '',
          fileId: fileIdRef || '',
          fileName: fileNameRef || '',
          nuevaFecha: nuevaFechaIso
        })
      });
      const json = await res.json();
      if (!json || json.status !== 'success') {
        mostrarToast('⚠️ Fecha cambiada localmente; el servidor no confirmó el cambio.');
        return false;
      }
    } catch (err) {
      console.warn('Aviso sincronización remota edición de fecha:', err);
      mostrarToast('⚠️ Fecha cambiada localmente; no se pudo sincronizar con Google Sheets.');
      return false;
    }
  }
  return true;
}
window.editarFechaActividad = editarFechaActividad;



// ==================== VISTA 2: MATRIZ DE CUMPLIMIENTO ANUAL ====================

function actualizarSelectorMesesMatriz() {
  const selectMes = document.getElementById('matriz-filtro-mes');
  if (!selectMes) return;

  const anio = (document.getElementById('matriz-filtro-anio')?.value || AppState.matrizAnio || '2026').trim();
  const currentVal = (document.getElementById('matriz-filtro-mes')?.value || AppState.matrizMes || 'todos').trim();

  // Contar sedes únicas con actividades para cada mes en el año evaluado
  const sedesPorMes = {
    '01': 0, '02': 0, '03': 0, '04': 0, '05': 0, '06': 0,
    '07': 0, '08': 0, '09': 0, '10': 0, '11': 0, '12': 0
  };
  let sedesConActAnio = 0;

  Object.values(AppState.establecimientos).forEach(e => {
    const acts = obtenerActividadesDeSede(e);
    const actsAnio = acts.filter(a => {
      if (anio === 'todos') return true;
      return extraerAnioDeFecha(a.fechaActividad) === anio;
    });

    if (actsAnio.length > 0) {
      sedesConActAnio++;
    }

    const mesesVistosParaSede = new Set();
    actsAnio.forEach(a => {
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      if (mInfo && mInfo.mes) {
        const mCod = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
        mesesVistosParaSede.add(mCod);
      }
    });

    mesesVistosParaSede.forEach(mCod => {
      if (sedesPorMes[mCod] !== undefined) {
        sedesPorMes[mCod]++;
      }
    });
  });

  selectMes.innerHTML = '';

  const optTodos = document.createElement('option');
  optTodos.value = 'todos';
  optTodos.textContent = `🗓️ Todo el Año (Anual) - ${sedesConActAnio} sedes`;
  if (currentVal === 'todos') optTodos.selected = true;
  selectMes.appendChild(optTodos);

  for (let m = 1; m <= 12; m++) {
    const mCod = (m < 10 ? '0' : '') + m;
    const count = sedesPorMes[mCod] || 0;
    const opt = document.createElement('option');
    opt.value = mCod;
    opt.textContent = `${mCod} - ${MESES_NOMBRES[m - 1]} (${count} ${count === 1 ? 'sede' : 'sedes'})`;
    if (mCod === currentVal) opt.selected = true;
    selectMes.appendChild(opt);
  }
}
window.actualizarSelectorMesesMatriz = actualizarSelectorMesesMatriz;

function renderFiltrosMatriz() {
  const selectOrg = document.getElementById('matriz-filtro-org');
  const selectLoc = document.getElementById('matriz-filtro-loc');

  if (selectOrg && selectOrg.children.length <= 1) {
    const orgs = new Set();
    Object.values(AppState.establecimientos).forEach(e => {
      if (e.organismo) orgs.add(e.organismo);
    });
    Array.from(orgs).sort().forEach(org => {
      const opt = document.createElement('option');
      opt.value = org;
      opt.textContent = org;
      selectOrg.appendChild(opt);
    });
  }

  if (selectLoc && selectLoc.children.length <= 1) {
    const locs = new Set();
    Object.values(AppState.establecimientos).forEach(e => {
      if (e.localidad && e.localidad !== 'Entre Ríos') locs.add(e.localidad);
    });
    Array.from(locs).sort().forEach(loc => {
      const opt = document.createElement('option');
      opt.value = loc;
      opt.textContent = loc;
      selectLoc.appendChild(opt);
    });
  }

  actualizarSelectorMesesMatriz();
}

function cambiarFiltroAnioMatriz(val) {
  AppState.matrizAnio = val;
  actualizarSelectorMesesMatriz();
  renderMatrizAnual();
}
window.cambiarFiltroAnioMatriz = cambiarFiltroAnioMatriz;

function cambiarFiltroOrgMatriz(val) {
  AppState.matrizFiltroOrg = val;
  renderMatrizAnual();
}
window.cambiarFiltroOrgMatriz = cambiarFiltroOrgMatriz;

function cambiarFiltroLocMatriz(val) {
  AppState.matrizFiltroLoc = val;
  renderMatrizAnual();
}
window.cambiarFiltroLocMatriz = cambiarFiltroLocMatriz;

function cambiarFiltroMesMatriz(val) {
  AppState.matrizMes = val || 'todos';
  renderMatrizAnual();
}
window.cambiarFiltroMesMatriz = cambiarFiltroMesMatriz;

function cambiarModoVistaMatriz(modo) {
  AppState.matrizModoVista = modo;
  const btnAct = document.getElementById('btn-modo-matriz-act');
  const btnMes = document.getElementById('btn-modo-matriz-mes');
  if (btnAct && btnMes) {
    if (modo === 'meses') {
      btnMes.className = 'px-3 py-1 rounded-md text-xs font-bold transition bg-white text-blue-900 shadow-2xs flex items-center gap-1.5';
      btnAct.className = 'px-3 py-1 rounded-md text-xs font-bold transition text-slate-600 hover:text-slate-900 flex items-center gap-1.5';
    } else {
      btnAct.className = 'px-3 py-1 rounded-md text-xs font-bold transition bg-white text-blue-900 shadow-2xs flex items-center gap-1.5';
      btnMes.className = 'px-3 py-1 rounded-md text-xs font-bold transition text-slate-600 hover:text-slate-900 flex items-center gap-1.5';
    }
  }
  renderMatrizAnual();
}
window.cambiarModoVistaMatriz = cambiarModoVistaMatriz;

function cambiarFiltroDocsMatriz(val) {
  AppState.matrizFiltroDocs = val;
  renderMatrizAnual();
}
window.cambiarFiltroDocsMatriz = cambiarFiltroDocsMatriz;

function cambiarFiltroTextoMatriz(val) {
  AppState.matrizFiltroTexto = val;
  renderMatrizAnual();
}
window.cambiarFiltroTextoMatriz = cambiarFiltroTextoMatriz;

function renderMatrizAnual() {
  const tbody = document.getElementById('matriz-tabla-body');
  const thead = document.getElementById('matriz-tabla-head');
  const tfoot = document.getElementById('matriz-tabla-foot');
  const counterSpan = document.getElementById('matriz-contador');
  if (!tbody) return;

  const anio = (document.getElementById('matriz-filtro-anio')?.value || AppState.matrizAnio || '2026').trim();
  const mesFiltro = (document.getElementById('matriz-filtro-mes')?.value || AppState.matrizMes || 'todos').trim();
  const modoVista = AppState.matrizModoVista || 'actividades';
  const orgFiltro = (document.getElementById('matriz-filtro-org')?.value || AppState.matrizFiltroOrg || '').trim();
  const locFiltro = (document.getElementById('matriz-filtro-loc')?.value || AppState.matrizFiltroLoc || '').trim();
  const textFiltro = (document.getElementById('matriz-buscar-texto')?.value || AppState.matrizFiltroTexto || '').toLowerCase().trim();
  const docsFiltro = (document.getElementById('matriz-filtro-docs')?.value || AppState.matrizFiltroDocs || '').trim();

  const MESES_ABR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  // 1. Renderizar cabecera según el modo (Por Actividades Técnicas vs Por Meses Ene-Dic)
  if (thead) {
    if (modoVista === 'meses') {
      let thMesesHtml = '';
      MESES_ABR.forEach((mNombre, idx) => {
        const mCod = (idx + 1 < 10 ? '0' : '') + (idx + 1);
        const esMesActivo = (mesFiltro === mCod);
        thMesesHtml += `<th class="text-center px-2 min-w-[52px] ${esMesActivo ? 'bg-amber-600 text-white font-extrabold' : ''}" title="${MESES_NOMBRES[idx]}">${mNombre}</th>`;
      });

      const thTotalTitle = (mesFiltro !== 'todos')
        ? `Total de actividades en ${MESES_NOMBRES[parseInt(mesFiltro, 10) - 1]}`
        : 'Total de actividades en el año';
      const thTotalLabel = (mesFiltro !== 'todos')
        ? `Total ${MESES_ABR[parseInt(mesFiltro, 10) - 1]}`
        : 'Total';

      thead.innerHTML = `
        <tr>
          <th class="sticky left-0 z-30 bg-[#07253d] w-14">N° Est</th>
          <th class="text-left px-3 min-w-[200px]">Establecimiento</th>
          <th class="text-left px-3 min-w-[160px]">Organismo</th>
          <th class="px-3 min-w-[120px]">Localidad</th>
          <th class="px-2 min-w-[70px] text-center" title="Superficie cubierta en m². Sedes con más de 1.000 m² requieren mediciones técnicas obligatorias">Sup. m²</th>
          ${thMesesHtml}
          <th class="bg-[#07253d] font-black text-center px-3 min-w-[65px]" title="${thTotalTitle}">${thTotalLabel}</th>
          <th class="bg-[#07253d] text-right px-3 min-w-[70px]">Acción</th>
        </tr>
      `;
    } else {
      const thTotalTitle = (mesFiltro !== 'todos')
        ? `Total de actividades en ${MESES_NOMBRES[parseInt(mesFiltro, 10) - 1]}`
        : 'Total del período';
      const thTotalLabel = (mesFiltro !== 'todos')
        ? `Total ${MESES_ABR[parseInt(mesFiltro, 10) - 1]}`
        : 'Total';

      thead.innerHTML = `
        <tr>
          <th class="sticky left-0 z-30 bg-[#07253d] w-14">N° Est</th>
          <th class="text-left px-3 min-w-[200px]">Establecimiento</th>
          <th class="text-left px-3 min-w-[160px]">Organismo</th>
          <th class="px-3 min-w-[120px]">Localidad</th>
          <th class="px-2 min-w-[70px] text-center" title="Superficie cubierta en m². Sedes con más de 1.000 m² requieren mediciones técnicas obligatorias">Sup. m²</th>
          <th title="Constancia de Visita Oficial (CV firmado in situ)">CV</th>
          <th title="Informe Técnico de Relevamiento / Visita">Informe</th>
          <th title="Confección de RGRL (Dec. 351/79)">RGRL</th>
          <th title="Confección de RAR (Nómina expuestos SRT)">RAR</th>
          <th title="Muestra de Agua (Toma in situ)">Agua Toma</th>
          <th title="Análisis de Agua (Protocolo Laboratorio)">Agua Lab</th>
          <th title="Medición de Puesta a Tierra (Res. SRT 900/15)">PAT</th>
          <th title="Medición de Ruido (Res. SRT 85/12)">Ruido</th>
          <th title="Medición de Iluminación (Res. SRT 84/12)">Ilum</th>
          <th title="Ergonomía Res. 886/15 SRT">Res 886</th>
          <th title="Capacitaciones HyS dictadas">Capacit.</th>
          <th title="Evaluación de Carga de Fuego">Carga Fuego</th>
          <th title="Simulacros de Evacuación">Simulacro</th>
          <th class="bg-[#07253d] font-black text-center px-3" title="${thTotalTitle}">${thTotalLabel}</th>
          <th class="bg-[#07253d] text-right px-3">Acción</th>
        </tr>
      `;
    }
  }

  // 2. Filtrar establecimientos por texto, organismo y localidad
  const establecimientosFiltrados = Object.values(AppState.establecimientos).filter(e => {
    if (orgFiltro && e.organismo !== orgFiltro) return false;
    if (locFiltro && e.localidad !== locFiltro) return false;
    if (textFiltro) {
      const match = (e.organismo && e.organismo.toLowerCase().includes(textFiltro)) ||
                    (e.nombreEstablecimiento && e.nombreEstablecimiento.toLowerCase().includes(textFiltro)) ||
                    (e.domicilio && e.domicilio.toLowerCase().includes(textFiltro)) ||
                    (e.localidad && e.localidad.toLowerCase().includes(textFiltro)) ||
                    (e.nroEstab && e.nroEstab.toString().includes(textFiltro));
      if (!match) return false;
    }
    return true;
  });

  // Métricas del resumen en cabecera y acumuladores del pie de tabla (tfoot)
  let totalActividadesPeriodo = 0;
  let sedesMostradas = 0;
  const totalesPorColumna = {};
  Object.keys(CATALOGO_ACTIVIDADES).forEach(k => totalesPorColumna[k] = 0);
  const totalesPorMesColumna = {
    '01': 0, '02': 0, '03': 0, '04': 0, '05': 0, '06': 0,
    '07': 0, '08': 0, '09': 0, '10': 0, '11': 0, '12': 0
  };

  tbody.innerHTML = '';
  if (tfoot) tfoot.innerHTML = '';

  const totalCols = (modoVista === 'meses') ? 19 : 20;

  if (establecimientosFiltrados.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${totalCols}" class="text-center py-10 text-slate-400 text-xs font-semibold">
          No se encontraron sedes que coincidan con los filtros aplicados.
        </td>
      </tr>
    `;
    if (counterSpan) {
      counterSpan.textContent = `Mostrando 0 de ${Object.keys(AppState.establecimientos).length} sedes (${anio === 'todos' ? 'Histórico' : 'Año ' + anio})`;
    }
    actualizarKPIsMatriz(0, 0, 0, mesFiltro, anio);
    return;
  }

  establecimientosFiltrados.forEach(e => {
    const acts = obtenerActividadesDeSede(e);
    
    // Filtrar actividades correspondientes al año seleccionado
    const actsDelAnio = acts.filter(a => {
      if (anio === 'todos') return true;
      const anioAct = extraerAnioDeFecha(a.fechaActividad);
      return anioAct === anio;
    });

    // Actividades específicas del período / mes seleccionado
    const actsPeriodo = actsDelAnio.filter(a => {
      if (mesFiltro === 'todos') return true;
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      if (!mInfo || !mInfo.mes) return false;
      const mKey = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
      return mKey === mesFiltro;
    });

    // REGLA FUNDAMENTAL DE PERÍODO:
    // Si se filtra por un mes específico, descartar INMEDIATAMENTE toda sede que no tenga actividades en ese mes
    if (mesFiltro !== 'todos') {
      if (docsFiltro === 'sin_docs') {
        if (actsPeriodo.length > 0) return;
      } else {
        if (actsPeriodo.length === 0) return;
      }
    }
    // Si se evalúa el año consolidado con 'con_docs', descartar si no tiene actividades en el año
    if (mesFiltro === 'todos' && docsFiltro === 'con_docs' && actsDelAnio.length === 0) {
      return;
    }

    // Conteo por cada actividad técnica en el período evaluado
    const conteoSede = {};
    Object.keys(CATALOGO_ACTIVIDADES).forEach(k => conteoSede[k] = 0);

    actsPeriodo.forEach(a => {
      const actNorm = normalizarTipoActividad(a.tipoActividad);
      if (conteoSede[actNorm] !== undefined) {
        conteoSede[actNorm]++;
      } else if (conteoSede[a.tipoActividad] !== undefined) {
        conteoSede[a.tipoActividad]++;
      }
    });

    // Conteo por cada mes del año (para la vista mensual Ene-Dic)
    const conteoMesSede = {
      '01': [], '02': [], '03': [], '04': [], '05': [], '06': [],
      '07': [], '08': [], '09': [], '10': [], '11': [], '12': []
    };
    actsDelAnio.forEach(a => {
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      if (mInfo && mInfo.mes) {
        const mCod = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
        if (conteoMesSede[mCod]) {
          conteoMesSede[mCod].push(a);
        }
      }
    });

    // Total de actividades de la sede en el período
    let totalSedePeriodo = (modoVista === 'meses' && mesFiltro === 'todos')
      ? actsDelAnio.length
      : actsPeriodo.length;

    let sumaActividadesCatalogo = 0;
    Object.keys(CATALOGO_ACTIVIDADES).forEach(k => {
      sumaActividadesCatalogo += (conteoSede[k] || 0);
    });
    if (modoVista === 'actividades' && sumaActividadesCatalogo > totalSedePeriodo) {
      totalSedePeriodo = sumaActividadesCatalogo;
    }

    // REGLA 2: Filtro por Estado / Documentos específicos y Superficie
    if (docsFiltro === 'sup_mayor_1000') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup < 1000) return;
    } else if (docsFiltro === 'sup_menor_1000') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup >= 1000) return;
    } else if (docsFiltro === 'sup_sin_dato') {
      const sup = Number(e.superficie);
      if (sup && !isNaN(sup) && sup > 0) return;
    } else if (docsFiltro === 'sup_mayor_1000_sin_med') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup < 1000) return;
      const tieneMedicion = acts.some(a => {
        const actNorm = normalizarTipoActividad(a.tipoActividad);
        return actNorm === 'medicion_pat' || actNorm === 'medicion_ruido' || actNorm === 'medicion_iluminacion';
      });
      if (tieneMedicion) return;
    } else if (docsFiltro === 'sup_mayor_1000_con_med') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup < 1000) return;
      const tieneMedicion = acts.some(a => {
        const actNorm = normalizarTipoActividad(a.tipoActividad);
        return actNorm === 'medicion_pat' || actNorm === 'medicion_ruido' || actNorm === 'medicion_iluminacion';
      });
      if (!tieneMedicion) return;
    } else if (docsFiltro === 'con_docs') {
      if (totalSedePeriodo <= 0) return;
    } else if (docsFiltro === 'sin_docs') {
      if (totalSedePeriodo > 0) return;
    } else if (docsFiltro.startsWith('con_')) {
      const actTarget = docsFiltro.replace('con_', '');
      const countPeriodo = conteoSede[actTarget] || 0;
      if (countPeriodo <= 0) return;
    } else if (docsFiltro.startsWith('sin_')) {
      const actTarget = docsFiltro.replace('sin_', '');
      const countPeriodo = conteoSede[actTarget] || 0;
      if (countPeriodo > 0) return;
    }

    sedesMostradas++;
    totalActividadesPeriodo += totalSedePeriodo;

    // Acumular columnas para el pie de tabla (tfoot)
    Object.keys(CATALOGO_ACTIVIDADES).forEach(k => {
      totalesPorColumna[k] += (conteoSede[k] || 0);
    });
    for (let m = 1; m <= 12; m++) {
      const mCod = (m < 10 ? '0' : '') + m;
      totalesPorMesColumna[mCod] += (conteoMesSede[mCod] || []).length;
    }

    const tr = document.createElement('tr');
    tr.className = 'hover:bg-blue-50/40 border-b border-slate-100 text-xs transition cursor-pointer';
    tr.onclick = (event) => {
      if (event.target.tagName !== 'BUTTON' && event.target.tagName !== 'A' && !event.target.closest('button') && !event.target.closest('a')) {
        irAFichaEstablecimiento(e.id);
      }
    };

    let supBadge = '';
    const numSup = Number(e.superficie);
    if (!numSup || isNaN(numSup) || numSup <= 0) {
      supBadge = `<button onclick="abrirModalEditarSuperficie('${e.id}'); event.stopPropagation();" class="text-[10px] text-slate-400 hover:text-blue-700 hover:bg-blue-50 px-1.5 py-0.5 rounded border border-dashed border-slate-300 font-mono transition" title="Sin dato de m². Click para ingresar">+ m²</button>`;
    } else if (numSup >= 1000) {
      supBadge = `<button onclick="abrirModalEditarSuperficie('${e.id}'); event.stopPropagation();" class="text-[11px] text-purple-900 bg-purple-100 hover:bg-purple-200 px-1.5 py-0.5 rounded font-black border border-purple-300 flex items-center justify-center gap-1 mx-auto transition" title="Superficie: ${numSup} m² (Requiere Mediciones Obligatorias: PAT, Ruido, Ilum). Click para editar"><i class="fa-solid fa-bolt text-[9px] text-purple-600"></i> ${numSup}</button>`;
    } else {
      supBadge = `<button onclick="abrirModalEditarSuperficie('${e.id}'); event.stopPropagation();" class="text-[11px] text-slate-700 bg-slate-100 hover:bg-slate-200 px-1.5 py-0.5 rounded font-bold border border-slate-200 mx-auto transition" title="Superficie: ${numSup} m² (<1000 m²). Click para editar">${numSup}</button>`;
    }

    let cellsHtml = `
      <td class="py-2.5 px-3 font-mono font-bold text-slate-700 whitespace-nowrap bg-white sticky left-0 z-10 border-r border-slate-200">
        ${e.nroEstab ? `#${e.nroEstab}` : '-'}
      </td>
      <td class="py-2.5 px-3 font-semibold text-slate-900 max-w-[200px] truncate" title="${escapeHtml(e.nombreEstablecimiento)}">
        ${escapeHtml(e.nombreEstablecimiento)}
      </td>
      <td class="py-2.5 px-3 text-slate-600 max-w-[160px] truncate" title="${escapeHtml(e.organismo)}">
        ${escapeHtml(e.organismo)}
      </td>
      <td class="py-2.5 px-3 text-slate-500 whitespace-nowrap">
        ${escapeHtml(e.localidad)}
      </td>
      <td class="py-2.5 px-2 text-center whitespace-nowrap">
        ${supBadge}
      </td>
    `;

    if (modoVista === 'meses') {
      // Columnas mensuales de Enero a Diciembre
      for (let m = 1; m <= 12; m++) {
        const mCod = (m < 10 ? '0' : '') + m;
        const actsMes = conteoMesSede[mCod] || [];
        const count = actsMes.length;
        const esMesActivo = (mesFiltro === mCod);
        let badgeHtml = '';

        if (count === 0) {
          badgeHtml = `<span class="text-slate-300 font-mono text-[11px]">-</span>`;
        } else {
          const titulosActs = actsMes.map(a => {
            const cat = CATALOGO_ACTIVIDADES[normalizarTipoActividad(a.tipoActividad)] || { nombre: a.tipoActividad };
            return `${cat.nombre} (${formatearFechaDdmmaaa(a.fechaActividad)})`;
          }).join('\n• ');

          if (count === 1) {
            badgeHtml = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs shadow-xs hover:scale-110 transition cursor-help" title="• ${escapeHtml(titulosActs)}">1</span>`;
          } else {
            badgeHtml = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-purple-100 text-purple-900 font-extrabold text-xs shadow-xs hover:scale-110 transition cursor-help" title="• ${escapeHtml(titulosActs)}">${count}</span>`;
          }
        }

        cellsHtml += `<td class="py-2.5 px-2 text-center whitespace-nowrap ${esMesActivo ? 'bg-amber-50/70 border-x border-amber-200' : ''}">${badgeHtml}</td>`;
      }

      // Columna Total (Total del mes seleccionado si hay mesFiltro, o Total Anual si es 'todos')
      cellsHtml += `
        <td class="py-2.5 px-3 text-center font-black whitespace-nowrap ${totalSedePeriodo > 0 ? 'text-blue-900 bg-blue-50/50' : 'text-slate-300'}">
          ${totalSedePeriodo}
        </td>
      `;
    } else {
      // Columnas por actividades técnicas
      Object.keys(CATALOGO_ACTIVIDADES).forEach(k => {
        const count = conteoSede[k] || 0;
        let badgeHtml = '';

        if (count === 0) {
          badgeHtml = `<span class="text-slate-300 font-mono text-[11px]">0</span>`;
        } else if (count === 1) {
          badgeHtml = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs shadow-xs">1</span>`;
        } else {
          badgeHtml = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-purple-100 text-purple-900 font-extrabold text-xs shadow-xs">${count}</span>`;
        }

        cellsHtml += `<td class="py-2.5 px-2 text-center whitespace-nowrap">${badgeHtml}</td>`;
      });

      // Columna Total del período
      cellsHtml += `
        <td class="py-2.5 px-3 text-center font-black whitespace-nowrap ${totalSedePeriodo > 0 ? 'text-blue-900 bg-blue-50/50' : 'text-slate-300'}">
          ${totalSedePeriodo}
        </td>
      `;
    }

    // Columna de Acciones rápidas
    cellsHtml += `
      <td class="py-2.5 px-3 text-right whitespace-nowrap">
        <button onclick="abrirModalSubidaRapida('${e.id}'); event.stopPropagation();" class="text-xs text-amber-600 hover:text-amber-800 font-semibold p-1 hover:bg-amber-100 rounded mr-1" title="Subida rápida (OCR) para esta sede">
          <i class="fa-solid fa-cloud-arrow-up"></i>
        </button>
        <button onclick="irAFichaEstablecimiento('${e.id}')" class="text-xs text-blue-700 hover:text-blue-900 font-semibold p-1 hover:bg-blue-100 rounded" title="Abrir Ficha de la sede">
          <i class="fa-solid fa-arrow-right"></i>
        </button>
      </td>
    `;

    tr.innerHTML = cellsHtml;
    tbody.appendChild(tr);
  });

  // Renderizar Pie de Tabla con Totales Acumulados
  if (tfoot) {
    if (sedesMostradas === 0) {
      tfoot.innerHTML = '';
    } else if (modoVista === 'meses') {
      let tdMesesHtml = '';
      for (let m = 1; m <= 12; m++) {
        const mCod = (m < 10 ? '0' : '') + m;
        const esMesActivo = (mesFiltro === mCod);
        const cVal = totalesPorMesColumna[mCod] || 0;
        tdMesesHtml += `<td class="py-2.5 px-2 text-center font-bold whitespace-nowrap ${esMesActivo ? 'bg-amber-600 text-white font-extrabold' : ''}">${cVal}</td>`;
      }
      const txtSedesFilas = (sedesMostradas === 1) ? '1 sede (1 fila)' : `${sedesMostradas} sedes (${sedesMostradas} filas)`;
      tfoot.innerHTML = `
        <tr class="bg-[#07253d] text-white font-extrabold border-t-2 border-slate-700 shadow-md">
          <td class="sticky left-0 z-30 bg-[#07253d] text-center font-black py-2.5 px-3">TOTAL</td>
          <td class="py-2.5 px-3 text-amber-300 font-black truncate" colspan="4">${txtSedesFilas}</td>
          ${tdMesesHtml}
          <td class="text-center py-2.5 px-3 bg-[#051c2e] text-amber-300 font-black text-sm whitespace-nowrap">${totalActividadesPeriodo}</td>
          <td class="text-right py-2.5 px-3">-</td>
        </tr>
      `;
    } else {
      let tdActsHtml = '';
      Object.keys(CATALOGO_ACTIVIDADES).forEach(k => {
        const cVal = totalesPorColumna[k] || 0;
        tdActsHtml += `<td class="py-2.5 px-2 text-center font-bold whitespace-nowrap ${cVal > 0 ? 'text-emerald-300' : 'text-slate-400'}">${cVal}</td>`;
      });
      const txtSedesFilas = (sedesMostradas === 1) ? '1 sede (1 fila)' : `${sedesMostradas} sedes (${sedesMostradas} filas)`;
      tfoot.innerHTML = `
        <tr class="bg-[#07253d] text-white font-extrabold border-t-2 border-slate-700 shadow-md">
          <td class="sticky left-0 z-30 bg-[#07253d] text-center font-black py-2.5 px-3">TOTAL</td>
          <td class="py-2.5 px-3 text-amber-300 font-black truncate" colspan="4">${txtSedesFilas}</td>
          ${tdActsHtml}
          <td class="text-center py-2.5 px-3 bg-[#051c2e] text-amber-300 font-black text-sm whitespace-nowrap">${totalActividadesPeriodo}</td>
          <td class="text-right py-2.5 px-3">-</td>
        </tr>
      `;
    }
  }

  const modoTxt = (modoVista === 'meses') ? ' (Evolución Mensual Ene-Dic)' : ' (Por Actividades Técnicas)';

  if (counterSpan) {
    if (mesFiltro !== 'todos') {
      const mesNombre = MESES_NOMBRES[parseInt(mesFiltro, 10) - 1];
      const txtCont = (sedesMostradas === 1) ? '1 de 1 sede (1 fila)' : `${sedesMostradas} de ${sedesMostradas} sedes (${sedesMostradas} filas)`;
      counterSpan.textContent = `Mostrando ${txtCont} • Mes ${mesNombre} ${anio === 'todos' ? '' : anio}${modoTxt}`;
    } else {
      counterSpan.textContent = `Mostrando ${sedesMostradas} de ${establecimientosFiltrados.length} sedes (${anio === 'todos' ? 'Histórico Completo' : 'Año ' + anio} • Consolidado Anual)${modoTxt}`;
    }
  }

  if (sedesMostradas === 0) {
    const mesTxtEmpty = (mesFiltro !== 'todos')
      ? ` en el mes de ${MESES_NOMBRES[parseInt(mesFiltro, 10) - 1]}`
      : '';
    tbody.innerHTML = `
      <tr>
        <td colspan="${totalCols}" class="text-center py-12 text-slate-400 text-xs font-semibold">
          <i class="fa-regular fa-calendar-xmark text-3xl mb-2 block text-slate-300"></i>
          No se encontraron sedes con actividades registradas${mesTxtEmpty} para los filtros aplicados.
        </td>
      </tr>
    `;
  }

  actualizarKPIsMatriz(totalActividadesPeriodo, sedesMostradas, establecimientosFiltrados.length, mesFiltro, anio, docsFiltro);
}

function calcularMetricasPlanHyS(anio = '2026', mesFiltro = 'todos') {
  const totalSedesProvincia = Object.keys(AppState.establecimientos).length || 452;
  
  let sedesVisitadasTotal = 0;
  let sedesVisitadasAnio = 0;
  const sedesConVisitaAnioSet = new Set();
  const sedesConVisitaTotalSet = new Set();
  
  const visitasPorMes = {
    '01': new Set(), '02': new Set(), '03': new Set(), '04': new Set(),
    '05': new Set(), '06': new Set(), '07': new Set(), '08': new Set(),
    '09': new Set(), '10': new Set(), '11': new Set(), '12': new Set()
  };

  let sedesMayor1000 = 0;
  let sedesMenor1000 = 0;
  let sedesSinDatoM2 = 0;
  let sedesMayor1000ConMediciones = 0;
  let sedesMayor1000SinMediciones = 0;

  Object.values(AppState.establecimientos).forEach(est => {
    const acts = obtenerActividadesDeSede(est);
    if (acts.length > 0) {
      sedesConVisitaTotalSet.add(est.id);
    }
    
    // Actividades del año
    const actsAnio = acts.filter(a => {
      if (anio === 'todos') return true;
      return extraerAnioDeFecha(a.fechaActividad) === anio;
    });

    if (actsAnio.length > 0) {
      sedesConVisitaAnioSet.add(est.id);
      actsAnio.forEach(a => {
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        if (mInfo && mInfo.mes) {
          const mCod = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
          if (visitasPorMes[mCod]) {
            visitasPorMes[mCod].add(est.id);
          }
        }
      });
    }

    // Superficie
    const supVal = Number(est.superficie);
    if (!supVal || isNaN(supVal) || supVal <= 0) {
      sedesSinDatoM2++;
    } else if (supVal >= 1000) {
      sedesMayor1000++;
      const tieneMedicion = acts.some(a => {
        const actNorm = normalizarTipoActividad(a.tipoActividad);
        return actNorm === 'medicion_pat' || actNorm === 'medicion_ruido' || actNorm === 'medicion_iluminacion';
      });
      if (tieneMedicion) {
        sedesMayor1000ConMediciones++;
      } else {
        sedesMayor1000SinMediciones++;
      }
    } else {
      sedesMenor1000++;
    }
  });

  sedesVisitadasTotal = sedesConVisitaTotalSet.size;
  sedesVisitadasAnio = sedesConVisitaAnioSet.size;

  return {
    totalSedesProvincia,
    sedesVisitadasTotal,
    sedesVisitadasAnio,
    visitasPorMes,
    sedesMayor1000,
    sedesMenor1000,
    sedesSinDatoM2,
    sedesMayor1000ConMediciones,
    sedesMayor1000SinMediciones
  };
}
window.calcularMetricasPlanHyS = calcularMetricasPlanHyS;

function actualizarKPIsMatriz(totalActs, sedesConAct, totalSedesBase, mesFiltro, anio, docsFiltro = '') {
  const metricas = calcularMetricasPlanHyS(anio, mesFiltro);
  const totalProvincial = metricas.totalSedesProvincia;
  const sedesVisitadasAnio = metricas.sedesVisitadasAnio;

  // 1. CARD 1: STOCK TOTAL PROVINCIAL (Plan 100%)
  const elStockVis = document.getElementById('kpi-stock-visitadas');
  const elStockPct = document.getElementById('kpi-stock-pct');
  const elStockPend = document.getElementById('kpi-stock-pendientes');
  const elStockBar = document.getElementById('kpi-stock-bar');
  if (elStockVis) elStockVis.textContent = sedesVisitadasAnio;
  const pctStock = totalProvincial > 0 ? ((sedesVisitadasAnio / totalProvincial) * 100).toFixed(1) : '0';
  if (elStockPct) elStockPct.textContent = `${pctStock}% cubierto`;
  const pendStock = Math.max(0, totalProvincial - sedesVisitadasAnio);
  if (elStockPend) elStockPend.textContent = `${pendStock} pendientes`;
  if (elStockBar) elStockBar.style.width = `${Math.min(100, parseFloat(pctStock))}%`;

  // 2. CARD 2: AVANCE MENSUAL (Meta 25-30 sedes/mes)
  const elMesTitulo = document.getElementById('kpi-mes-titulo');
  const elMesBadge = document.getElementById('kpi-mes-badge-status');
  const elMesVis = document.getElementById('kpi-mes-visitadas');
  const elMesPct = document.getElementById('kpi-mes-pct');
  const elMesBar = document.getElementById('kpi-mes-bar');

  let visitasMes = 0;
  let labelMes = 'Avance Mensual';
  if (mesFiltro && mesFiltro !== 'todos') {
    const idx = parseInt(mesFiltro, 10) - 1;
    labelMes = `Avance ${MESES_NOMBRES[idx] || 'Mes'}`;
    const mCod = (idx + 1 < 10 ? '0' : '') + (idx + 1);
    visitasMes = (metricas.visitasPorMes[mCod] ? metricas.visitasPorMes[mCod].size : 0);
  } else {
    // Si es todos, tomar el último mes activo del año
    let ultimoMesActivo = 0;
    for (let m = 12; m >= 1; m--) {
      const mCod = (m < 10 ? '0' : '') + m;
      if (metricas.visitasPorMes[mCod] && metricas.visitasPorMes[mCod].size > 0) {
        ultimoMesActivo = m;
        break;
      }
    }
    if (ultimoMesActivo > 0) {
      const mCod = (ultimoMesActivo < 10 ? '0' : '') + ultimoMesActivo;
      visitasMes = metricas.visitasPorMes[mCod].size;
      labelMes = `Últ. Mes (${MESES_NOMBRES[ultimoMesActivo - 1]})`;
    } else {
      visitasMes = 0;
      labelMes = 'Avance Mensual';
    }
  }

  if (elMesTitulo) elMesTitulo.textContent = labelMes;
  if (elMesVis) elMesVis.textContent = visitasMes;
  const pctMes = Math.min(100, Math.round((visitasMes / 25) * 100));
  if (elMesPct) elMesPct.textContent = `${pctMes}% de meta (25-30)`;
  if (elMesBar) elMesBar.style.width = `${pctMes}%`;

  if (elMesBadge) {
    if (visitasMes >= 25) {
      elMesBadge.className = 'text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800';
      elMesBadge.textContent = '✓ Meta Cumplida';
    } else if (visitasMes > 0) {
      elMesBadge.className = 'text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800';
      elMesBadge.textContent = 'Meta: 25-30';
    } else {
      elMesBadge.className = 'text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600';
      elMesBadge.textContent = 'Meta: 25-30';
    }
  }

  // 3. CARD 3: AVANCE ACUMULADO DEL PLAN
  const elAcumVis = document.getElementById('kpi-acum-visitadas');
  const elAcumSub = document.getElementById('kpi-acum-subtitulo');
  const elAcumMeta = document.getElementById('kpi-acum-meta-val');
  const elAcumBadge = document.getElementById('kpi-acum-desvio-badge');
  const elAcumBar = document.getElementById('kpi-acum-bar');

  let mesNumParaAcum = 12;
  if (mesFiltro && mesFiltro !== 'todos') {
    mesNumParaAcum = parseInt(mesFiltro, 10);
  } else {
    const hoy = new Date();
    if (anio === hoy.getFullYear().toString()) {
      mesNumParaAcum = hoy.getMonth() + 1;
    }
  }

  let sedesAcumuladasPeriodo = new Set();
  for (let m = 1; m <= mesNumParaAcum; m++) {
    const mCod = (m < 10 ? '0' : '') + m;
    if (metricas.visitasPorMes[mCod]) {
      metricas.visitasPorMes[mCod].forEach(id => sedesAcumuladasPeriodo.add(id));
    }
  }
  const cantAcum = sedesAcumuladasPeriodo.size;
  const metaMinAcum = mesNumParaAcum * 25;
  const metaMaxAcum = mesNumParaAcum * 30;

  if (elAcumVis) elAcumVis.textContent = cantAcum;
  if (elAcumSub) elAcumSub.textContent = `Meta a Mes ${mesNumParaAcum}`;
  if (elAcumMeta) elAcumMeta.textContent = `${metaMinAcum} - ${metaMaxAcum} sedes`;
  
  const pctAcum = metaMinAcum > 0 ? Math.min(100, Math.round((cantAcum / metaMinAcum) * 100)) : 0;
  if (elAcumBar) elAcumBar.style.width = `${pctAcum}%`;

  if (elAcumBadge) {
    if (cantAcum >= metaMinAcum) {
      elAcumBadge.className = 'text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800';
      elAcumBadge.textContent = '✓ Al día';
    } else if (cantAcum > 0) {
      const desvio = metaMinAcum - cantAcum;
      elAcumBadge.className = 'text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800';
      elAcumBadge.textContent = `-${desvio} sedes`;
    } else {
      elAcumBadge.className = 'text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600';
      elAcumBadge.textContent = 'Sin visitas';
    }
  }

  // 4. CARD 4: SEDES > 1000 m² (MEDICIONES OBLIGATORIAS)
  const elSupConMed = document.getElementById('kpi-sup-con-med');
  const elSupTotal = document.getElementById('kpi-sup-total');
  const elSupSinDato = document.getElementById('kpi-sup-sin-dato');
  const elSupBar = document.getElementById('kpi-sup-bar');

  if (elSupConMed) elSupConMed.textContent = metricas.sedesMayor1000ConMediciones;
  if (elSupTotal) elSupTotal.textContent = metricas.sedesMayor1000;
  if (elSupSinDato) {
    if (metricas.sedesSinDatoM2 > 0) {
      elSupSinDato.textContent = `${metricas.sedesSinDatoM2} sin dato de m²`;
      elSupSinDato.className = 'text-amber-700 font-bold';
    } else {
      elSupSinDato.textContent = `${metricas.sedesMayor1000SinMediciones} pendientes de med.`;
      elSupSinDato.className = 'text-purple-700 font-bold';
    }
  }
  const pctSup = metricas.sedesMayor1000 > 0 ? Math.round((metricas.sedesMayor1000ConMediciones / metricas.sedesMayor1000) * 100) : 0;
  if (elSupBar) elSupBar.style.width = `${pctSup}%`;
}

function irAFichaEstablecimiento(estId) {
  cambiarModulo('ficha');
  seleccionarEstablecimiento(estId);
}

// Exportación a Excel / CSV con BOM adaptada a modo Actividades o Mensual
function exportarMatrizCSV() {
  const anio = (document.getElementById('matriz-filtro-anio')?.value || AppState.matrizAnio || '2026').trim();
  const mesFiltro = (document.getElementById('matriz-filtro-mes')?.value || AppState.matrizMes || 'todos').trim();
  const modoVista = AppState.matrizModoVista || 'actividades';
  const orgFiltro = (document.getElementById('matriz-filtro-org')?.value || AppState.matrizFiltroOrg || '').trim();
  const locFiltro = (document.getElementById('matriz-filtro-loc')?.value || AppState.matrizFiltroLoc || '').trim();
  const textFiltro = (document.getElementById('matriz-buscar-texto')?.value || AppState.matrizFiltroTexto || '').toLowerCase().trim();
  const docsFiltro = (document.getElementById('matriz-filtro-docs')?.value || AppState.matrizFiltroDocs || '').trim();

  const MESES_ABR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  const establecimientos = Object.values(AppState.establecimientos).filter(e => {
    if (orgFiltro && e.organismo !== orgFiltro) return false;
    if (locFiltro && e.localidad !== locFiltro) return false;
    if (textFiltro) {
      const match = (e.organismo && e.organismo.toLowerCase().includes(textFiltro)) ||
                    (e.nombreEstablecimiento && e.nombreEstablecimiento.toLowerCase().includes(textFiltro)) ||
                    (e.domicilio && e.domicilio.toLowerCase().includes(textFiltro)) ||
                    (e.localidad && e.localidad.toLowerCase().includes(textFiltro)) ||
                    (e.nroEstab && e.nroEstab.toString().includes(textFiltro));
      if (!match) return false;
    }
    return true;
  });

  let filas = [];
  establecimientos.forEach(e => {
    const acts = obtenerActividadesDeSede(e);
    const actsDelAnio = acts.filter(a => {
      if (anio === 'todos') return true;
      return extraerAnioDeFecha(a.fechaActividad) === anio;
    });

    const actsPeriodo = actsDelAnio.filter(a => {
      if (mesFiltro === 'todos') return true;
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      if (!mInfo || !mInfo.mes) return false;
      const mKey = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
      return mKey === mesFiltro;
    });

    // Filtro estricto inmediato por mes
    if (mesFiltro !== 'todos') {
      if (docsFiltro === 'sin_docs') {
        if (actsPeriodo.length > 0) return;
      } else {
        if (actsPeriodo.length === 0) return;
      }
    }
    if (mesFiltro === 'todos' && docsFiltro === 'con_docs' && actsDelAnio.length === 0) {
      return;
    }

    // Total de actividades de la sede en el período
    let totalSedePeriodo = actsPeriodo.length;
    const conteoSede = {};
    Object.keys(CATALOGO_ACTIVIDADES).forEach(k => conteoSede[k] = 0);
    actsPeriodo.forEach(a => {
      const actNorm = normalizarTipoActividad(a.tipoActividad);
      if (conteoSede[actNorm] !== undefined) {
        conteoSede[actNorm]++;
      } else if (conteoSede[a.tipoActividad] !== undefined) {
        conteoSede[a.tipoActividad]++;
      }
    });
    let sumaActividadesCatalogo = 0;
    Object.keys(CATALOGO_ACTIVIDADES).forEach(k => {
      sumaActividadesCatalogo += (conteoSede[k] || 0);
    });
    if (modoVista === 'actividades' && sumaActividadesCatalogo > totalSedePeriodo) {
      totalSedePeriodo = sumaActividadesCatalogo;
    }

    // Filtro estricto por mes
    if (mesFiltro !== 'todos') {
      if (docsFiltro === 'sin_docs') {
        if (totalSedePeriodo > 0) return;
      } else {
        if (totalSedePeriodo === 0) return;
      }
    }

    // Filtros de Superficie y Mediciones Requeridas
    if (docsFiltro === 'sup_mayor_1000') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup < 1000) return;
    } else if (docsFiltro === 'sup_menor_1000') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup >= 1000) return;
    } else if (docsFiltro === 'sup_sin_dato') {
      const sup = Number(e.superficie);
      if (sup && !isNaN(sup) && sup > 0) return;
    } else if (docsFiltro === 'sup_mayor_1000_sin_med') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup < 1000) return;
      const tieneMedicion = acts.some(a => {
        const actNorm = normalizarTipoActividad(a.tipoActividad);
        return actNorm === 'medicion_pat' || actNorm === 'medicion_ruido' || actNorm === 'medicion_iluminacion';
      });
      if (tieneMedicion) return;
    } else if (docsFiltro === 'sup_mayor_1000_con_med') {
      const sup = Number(e.superficie);
      if (!sup || isNaN(sup) || sup < 1000) return;
      const tieneMedicion = acts.some(a => {
        const actNorm = normalizarTipoActividad(a.tipoActividad);
        return actNorm === 'medicion_pat' || actNorm === 'medicion_ruido' || actNorm === 'medicion_iluminacion';
      });
      if (!tieneMedicion) return;
    } else if (docsFiltro === 'con_docs') {
      if (totalSedePeriodo <= 0) return;
    } else if (docsFiltro === 'sin_docs') {
      if (totalSedePeriodo > 0) return;
    } else if (docsFiltro.startsWith('con_')) {
      const actTarget = docsFiltro.replace('con_', '');
      const countTarget = conteoSede[actTarget] || 0;
      if (countTarget <= 0) return;
    } else if (docsFiltro.startsWith('sin_')) {
      const actTarget = docsFiltro.replace('sin_', '');
      const countTarget = conteoSede[actTarget] || 0;
      if (countTarget > 0) return;
    }

    filas.push({ e, actsDelAnio, actsPeriodo });
  });

  let headers = [];
  if (modoVista === 'meses') {
    headers = [
      'N° Estab',
      'Organismo',
      'Nombre Establecimiento',
      'Localidad',
      'Superficie (m²)',
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
      mesFiltro !== 'todos' ? `Total ${MESES_ABR[parseInt(mesFiltro, 10) - 1]}` : 'Total Anual Realizado'
    ];
  } else {
    const activityHeaders = Object.values(CATALOGO_ACTIVIDADES).map(cat => cat.nombre);
    headers = [
      'N° Estab',
      'Organismo',
      'Nombre Establecimiento',
      'Localidad',
      'Superficie (m²)',
      ...activityHeaders,
      mesFiltro !== 'todos' ? `Total ${MESES_ABR[parseInt(mesFiltro, 10) - 1]}` : 'Total Período'
    ];
  }

  let csvContent = '\uFEFF';
  csvContent += headers.map(h => `"${h}"`).join(';') + '\r\n';

  let totalGeneralActs = 0;

  filas.forEach(({ e, actsDelAnio, actsPeriodo }) => {
    if (modoVista === 'meses') {
      const conteoMesSede = {
        '01': 0, '02': 0, '03': 0, '04': 0, '05': 0, '06': 0,
        '07': 0, '08': 0, '09': 0, '10': 0, '11': 0, '12': 0
      };
      actsDelAnio.forEach(a => {
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        if (mInfo && mInfo.mes) {
          const mCod = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
          if (conteoMesSede[mCod] !== undefined) {
            conteoMesSede[mCod]++;
          }
        }
      });

      const totalFila = (mesFiltro !== 'todos') ? actsPeriodo.length : actsDelAnio.length;
      totalGeneralActs += totalFila;

      const row = [
        e.nroEstab || '',
        e.organismo || '',
        e.nombreEstablecimiento || '',
        e.localidad || '',
        e.superficie || '',
        conteoMesSede['01'], conteoMesSede['02'], conteoMesSede['03'], conteoMesSede['04'],
        conteoMesSede['05'], conteoMesSede['06'], conteoMesSede['07'], conteoMesSede['08'],
        conteoMesSede['09'], conteoMesSede['10'], conteoMesSede['11'], conteoMesSede['12'],
        totalFila
      ];
      csvContent += row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';') + '\r\n';
    } else {
      const conteoSede = {};
      Object.keys(CATALOGO_ACTIVIDADES).forEach(k => conteoSede[k] = 0);
      actsPeriodo.forEach(a => {
        const actNorm = normalizarTipoActividad(a.tipoActividad);
        if (conteoSede[actNorm] !== undefined) {
          conteoSede[actNorm]++;
        } else if (conteoSede[a.tipoActividad] !== undefined) {
          conteoSede[a.tipoActividad]++;
        }
      });

      const totalFila = actsPeriodo.length;
      totalGeneralActs += totalFila;

      const row = [
        e.nroEstab || '',
        e.organismo || '',
        e.nombreEstablecimiento || '',
        e.localidad || '',
        e.superficie || '',
        ...Object.keys(CATALOGO_ACTIVIDADES).map(k => conteoSede[k] || 0),
        totalFila
      ];
      csvContent += row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';') + '\r\n';
    }
  });

  // Fila de resumen de totales al final del CSV
  const resumenRow = [
    'TOTAL',
    `${filas.length} sedes / filas`,
    '-',
    '-',
    '-'
  ];
  if (modoVista === 'meses') {
    for (let i = 0; i < 12; i++) resumenRow.push('');
  } else {
    Object.keys(CATALOGO_ACTIVIDADES).forEach(() => resumenRow.push(''));
  }
  resumenRow.push(totalGeneralActs);
  csvContent += resumenRow.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';') + '\r\n';

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  const sufijoModo = modoVista === 'meses' ? 'Mensual_Ene_Dic' : (mesFiltro !== 'todos' ? `Mes_${mesFiltro}` : 'Anual');
  link.setAttribute('download', `Matriz_Cumplimiento_HyS_${anio}_${sufijoModo}_IAPSER.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  mostrarToast(`Matriz exportada (${filas.length} filas / sedes).`);
}
window.exportarMatrizCSV = exportarMatrizCSV;

// ==================== VISTA 3: REPOSITORIO GLOBAL DE DOCUMENTOS ====================

function renderFiltrosRepositorio() {
  const selectOrg = document.getElementById('repo-filtro-org');
  const selectAct = document.getElementById('repo-filtro-act');

  if (selectOrg && selectOrg.children.length <= 1) {
    const orgs = new Set();
    Object.values(AppState.establecimientos).forEach(e => {
      if (e.organismo) orgs.add(e.organismo);
    });
    Array.from(orgs).sort().forEach(org => {
      const opt = document.createElement('option');
      opt.value = org;
      opt.textContent = org;
      selectOrg.appendChild(opt);
    });
  }

  if (selectAct && selectAct.children.length <= 1) {
    Object.values(CATALOGO_ACTIVIDADES).forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = `${cat.icono} ${cat.nombre}`;
      selectAct.appendChild(opt);
    });
  }
}

function filtrarRepositorio() {
  const sTxt = document.getElementById('repo-buscar-texto');
  const sOrg = document.getElementById('repo-filtro-org');
  const sAct = document.getElementById('repo-filtro-act');
  const sMes = document.getElementById('repo-filtro-mes');
  if (sTxt) AppState.repoFiltroTexto = sTxt.value;
  if (sOrg) AppState.repoFiltroOrg = sOrg.value;
  if (sAct) AppState.repoFiltroAct = sAct.value;
  if (sMes) AppState.repoFiltroMes = sMes.value;
  renderRepositorioGlobal(false);
  actualizarBotonCarpetaMes();
}
window.filtrarRepositorio = filtrarRepositorio;

function renderRepositorioGlobal(rebuildMonthFilter = true) {
  const tbody = document.getElementById('repo-tabla-body') || document.getElementById('tabla-repositorio-body');
  const counterSpan = document.getElementById('repo-contador');
  if (!tbody) return;

  const orgFiltro = AppState.repoFiltroOrg;
  const actFiltro = AppState.repoFiltroAct;
  const mesFiltro = AppState.repoFiltroMes;
  const textFiltro = (AppState.repoFiltroTexto || '').toLowerCase().trim();

  // Aplanar todos los registros de todos los establecimientos
  let todosLosRegistros = [];
  Object.keys(AppState.actividadesRegistradas).forEach(estId => {
    const est = AppState.establecimientos[estId] || (typeof PRELOADED_SURVEYS !== 'undefined' ? PRELOADED_SURVEYS[estId] : null);
    const acts = AppState.actividadesRegistradas[estId] || [];
    acts.forEach(a => {
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      todosLosRegistros.push({
        ...a,
        estId: estId,
        organismo: (est && (est.organismo || est.razonSocial)) || a.organismo || 'Sin Organismo',
        nombreEstablecimiento: (est && (est.nombreEstablecimiento || est.establecimiento)) || a.nombreEstablecimiento || 'Establecimiento',
        nroEstab: (est && est.nroEstab) || a.nroEstab || '',
        localidad: (est && est.localidad) || a.localidad || '',
        monthKey: a.monthKey || mInfo.key,
        monthLabel: a.monthLabel || mInfo.label,
        monthFolderUrl: a.monthFolderUrl || (AppState.carpetasMensuales[mInfo.key] ? AppState.carpetasMensuales[mInfo.key].url : '')
      });
    });
  });

  // Reconstruir selector de meses si es necesario
  if (rebuildMonthFilter) {
    actualizarSelectorMesesRepositorio(todosLosRegistros);
  }

  // Actualizar etiqueta del botón de carpeta mensual
  actualizarBotonCarpetaMes();

  // Ordenar cronológicamente descendente (más recientes primero)
  todosLosRegistros.sort((a, b) => {
    const fA = a.fechaActividad || '';
    const fB = b.fechaActividad || '';
    return fB.localeCompare(fA);
  });

  // Aplicar filtros
  const filtrados = todosLosRegistros.filter(r => {
    if (orgFiltro && r.organismo !== orgFiltro) return false;
    if (actFiltro && normalizarTipoActividad(r.tipoActividad) !== normalizarTipoActividad(actFiltro)) return false;
    if (mesFiltro && r.monthKey !== mesFiltro) return false;
    if (textFiltro) {
      const match = (r.organismo && r.organismo.toLowerCase().includes(textFiltro)) ||
                    (r.nombreEstablecimiento && r.nombreEstablecimiento.toLowerCase().includes(textFiltro)) ||
                    (r.fileName && r.fileName.toLowerCase().includes(textFiltro)) ||
                    (r.detalle && r.detalle.toLowerCase().includes(textFiltro)) ||
                    (r.preventor && r.preventor.toLowerCase().includes(textFiltro)) ||
                    (r.nroEstab && r.nroEstab.toString().includes(textFiltro)) ||
                    (r.monthLabel && r.monthLabel.toLowerCase().includes(textFiltro));
      if (!match) return false;
    }
    return true;
  });

  if (counterSpan) {
    counterSpan.textContent = `Mostrando ${filtrados.length} de ${todosLosRegistros.length} documentos cargados`;
  }

  tbody.innerHTML = '';

  if (filtrados.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center;padding:36px;color:var(--text-muted);font-style:italic;">
          <i class="fa-regular fa-folder-open" style="font-size:28px;display:block;margin-bottom:8px;color:#CBD5E1;"></i>
          No se encontraron documentos o registros que coincidan con los filtros aplicados.
        </td>
      </tr>
    `;
    return;
  }

  filtrados.forEach((r) => {
    const actNorm = normalizarTipoActividad(r.tipoActividad);
    const cat = CATALOGO_ACTIVIDADES[actNorm] || CATALOGO_ACTIVIDADES[r.tipoActividad] || { nombre: r.tipoActividad, icono: '📌', codigo: 'ACT' };
    const mInfo = parsearAnioMesCliente(r.fechaActividad);
    const mFolderUrl = r.monthFolderUrl || (AppState.carpetasMensuales[mInfo.key] ? AppState.carpetasMensuales[mInfo.key].url : '');

    const estadoAct = r.estadoActividad || 'Completado';
    let badgeEstadoClass = 'badge-stock-residual';
    const estLower = estadoAct.toLowerCase();
    if (estLower.includes('complet') || estLower.includes('apto') || estLower.includes('realiz')) {
      badgeEstadoClass = 'badge-stock-success';
    } else if (estLower.includes('análisis') || estLower.includes('analisis') || estLower.includes('proceso') || estLower.includes('espera')) {
      badgeEstadoClass = 'badge-stock-meta';
    } else if (estLower.includes('no apto') || estLower.includes('vencid') || estLower.includes('desvío') || estLower.includes('desvio')) {
      badgeEstadoClass = 'badge-stock-alert';
    }

    const tr = document.createElement('tr');

    tr.innerHTML = `
      <td style="width:100px;min-width:95px;max-width:105px;text-align:center;white-space:nowrap;font-family:var(--font-mono);font-size:12px;font-weight:600;">
        ${formatearFechaDdmmaaa(r.fechaActividad)}
      </td>
      <td style="min-width:270px;line-height:1.35;">
        <a href="#" onclick="irAFichaEstablecimiento('${r.estId}'); return false;" style="font-weight:700;color:var(--text-main);text-decoration:none;display:inline-block;" title="Abrir ficha de la sede">
          ${r.nroEstab ? `<span class="badge-stock badge-stock-residual" style="font-size:10px;padding:1px 5px;margin-right:5px;">#${r.nroEstab}</span>` : ''}
          ${escapeHtml(r.nombreEstablecimiento)}
        </a>
        <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
          ${escapeHtml(r.organismo)} ${r.localidad ? `· ${escapeHtml(r.localidad)}` : ''}
        </div>
      </td>
      <td style="width:200px;min-width:180px;max-width:220px;line-height:1.25;">
        <div style="display:flex;align-items:center;gap:6px;font-weight:600;font-size:12px;">
          <span style="font-size:14px;">${cat.icono || '📋'}</span>
          <span style="flex:1;">${escapeHtml(cat.nombre)}</span>
          <span class="badge-stock badge-stock-residual" style="font-size:10px;padding:1px 5px;flex-shrink:0;">${cat.codigo || actNorm}</span>
        </div>
        ${r.detalle ? `<div style="font-size:11px;color:var(--text-muted);margin-top:3px;white-space:normal;" title="${escapeHtml(r.detalle)}">${escapeHtml(r.detalle)}</div>` : ''}
      </td>
      <td style="min-width:240px;max-width:320px;">
        ${r.fileName ? `
          <div style="display:flex;align-items:center;gap:6px;font-family:var(--font-mono);font-size:11px;color:var(--text-main);" title="${escapeHtml(r.fileName)}">
            <i class="fa-solid fa-file-pdf" style="color:#dc2626;flex-shrink:0;font-size:13px;"></i>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:250px;">${escapeHtml(r.fileName)}</span>
          </div>
        ` : '<span style="font-size:11px;color:var(--text-muted);font-style:italic;">Sin archivo adjunto</span>'}
        <div style="margin-top:5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${r.fileUrl ? `
            <a href="${r.fileUrl}" target="_blank" class="chip" style="font-size:11px;font-weight:600;color:var(--primary);padding:2px 8px;min-height:auto;" title="Abrir archivo en Google Drive">
              <i class="fa-solid fa-arrow-up-right-from-square"></i> Ver Archivo
            </a>
          ` : (r.fileName ? `
            <span class="badge-stock badge-stock-residual" style="font-size:10px;" title="Documento registrado localmente">
              <i class="fa-solid fa-clock"></i> Guardado Local
            </span>
            <button type="button" onclick="abrirModalSubirArchivoParaRegistro('${r.id}', '${r.estId}', '${r.tipoActividad}')" class="chip" style="font-size:10px;font-weight:600;padding:2px 6px;min-height:auto;background:var(--primary);color:#fff;" title="Subir archivo a Google Drive">
              <i class="fa-solid fa-cloud-arrow-up"></i> Subir
            </button>
          ` : '')}
        </div>
      </td>
      <td style="width:160px;min-width:140px;max-width:180px;line-height:1.3;">
        <div style="font-weight:600;font-size:12px;color:var(--text-main);">${escapeHtml(r.preventor || 'Lic. HyS Asignado')}</div>
        <div style="margin-top:3px;">
          <span class="badge-stock ${badgeEstadoClass}" style="font-size:10px;padding:1px 6px;">
            ${escapeHtml(estadoAct)}
          </span>
        </div>
      </td>
      <td style="width:120px;min-width:110px;max-width:130px;text-align:center;">
        ${mFolderUrl ? `
          <a href="${mFolderUrl}" target="_blank" class="chip" style="font-size:11px;font-weight:600;color:#92400E;background:#FEF3C7;border-color:#FCD34D;padding:3px 8px;min-height:auto;display:inline-flex;align-items:center;gap:4px;" title="Abrir carpeta mensual en Google Drive">
            <i class="fa-solid fa-folder-open"></i> ${escapeHtml(mInfo.key)}
          </a>
        ` : `
          <button type="button" onclick="abrirCarpetaMensualParaClave('${mInfo.key}')" class="chip" style="font-size:10px;padding:3px 6px;min-height:auto;display:inline-flex;align-items:center;gap:4px;" title="Ver en carpetas mensuales">
            <i class="fa-solid fa-folder" style="color:var(--text-muted);"></i> ${escapeHtml(mInfo.key || 'S/D')}
          </button>
        `}
      </td>
      <td style="width:105px;min-width:95px;max-width:115px;text-align:center;">
        <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
          <button type="button" class="chip" onclick="irAFichaEstablecimiento('${r.estId}')" title="Ver ficha completa de la sede" style="font-size:11px;padding:4px 8px;min-height:auto;">
            <i class="fa-solid fa-arrow-right"></i> Sede
          </button>
          <button type="button" onclick="eliminarDocumentoActividad('${r.id || r.fileId || r.fileName}', '${r.estId}')" style="background:none;border:none;color:#dc2626;cursor:pointer;padding:4px;" title="Eliminar documento">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function actualizarSelectorMesesRepositorio(todosLosRegistros) {
  const selectMes = document.getElementById('repo-filtro-mes');
  if (!selectMes) return;

  const currentVal = AppState.repoFiltroMes;
  const ahora = new Date();
  const limitePeriodoNum = (ahora.getFullYear() * 100) + (ahora.getMonth() + 1);

  // Recopilar meses únicos con clave canónica YYYY-MM
  const monthMap = {};
  todosLosRegistros.forEach(r => {
    if (r.monthKey) {
      const mMatch = String(r.monthKey).match(/^(\d{4})[-_\.]?(\d{2})/);
      if (mMatch) {
        const y = parseInt(mMatch[1], 10);
        const m = parseInt(mMatch[2], 10);
        if (y * 100 + m > limitePeriodoNum || y < 2020) return;
        const canonKey = `${y}-${m < 10 ? '0' : ''}${m}`;
        if (!monthMap[canonKey]) {
          monthMap[canonKey] = { label: r.monthLabel || canonKey, count: 0 };
        }
        monthMap[canonKey].count++;
      }
    }
  });

  // Agregar también meses registrados en AppState.carpetasMensuales (filtrando <= limitePeriodoNum)
  Object.keys(AppState.carpetasMensuales).forEach(k => {
    const mMatch = String(k).match(/^(\d{4})[-_\.]?(\d{2})/);
    if (mMatch) {
      const y = parseInt(mMatch[1], 10);
      const m = parseInt(mMatch[2], 10);
      if (y * 100 + m > limitePeriodoNum || y < 2020) return;
      const canonKey = `${y}-${m < 10 ? '0' : ''}${m}`;
      if (!monthMap[canonKey]) {
        monthMap[canonKey] = { label: AppState.carpetasMensuales[k].label || canonKey, count: 0 };
      }
    }
  });

  // Si no hay meses todavía, agregar mes actual por defecto
  const mActual = parsearAnioMesCliente(new Date().toISOString().substring(0, 10));
  if (mActual && mActual.key && !monthMap[mActual.key]) {
    monthMap[mActual.key] = { label: mActual.label, count: 0 };
  }

  const sortedKeys = Object.keys(monthMap).sort().reverse();

  selectMes.innerHTML = `<option value="">Todos los Meses (${todosLosRegistros.length})</option>`;
  sortedKeys.forEach(k => {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = `${monthMap[k].label} (${monthMap[k].count})`;
    if (k === currentVal) opt.selected = true;
    selectMes.appendChild(opt);
  });
}

function actualizarBotonCarpetaMes() {
  const btn = document.getElementById('btn-abrir-carpeta-mes-repo');
  const label = document.getElementById('label-abrir-carpeta-mes-repo');
  if (!btn || !label) return;

  if (AppState.repoFiltroMes) {
    const data = AppState.carpetasMensuales[AppState.repoFiltroMes];
    const lbl = data ? data.label : AppState.repoFiltroMes;
    label.textContent = `Abrir Carpeta ${lbl} en Drive`;
    btn.title = `Abrir carpeta mensual ${lbl} en Google Drive (sin subcarpetas)`;
  } else {
    label.textContent = `Carpetas Mensuales en Drive`;
    btn.title = `Ver y abrir carpetas mensuales en Google Drive`;
  }
}

// ==================== MODALES Y CARGA DE DOCUMENTOS ====================

let currentActividadModal = null;
let archivoSeleccionadoBase64 = null;
let archivoSeleccionadoMeta = null;

function abrirModalRegistrarActividad(actividadId) {
  const est = AppState.establecimientoSeleccionado;
  if (!est) {
    alert('Por favor selecciona un establecimiento primero.');
    return;
  }

  currentActividadModal = actividadId || 'constancia_visita';
  archivoSeleccionadoBase64 = null;
  archivoSeleccionadoMeta = null;

  const modal = document.getElementById('modal-registro-actividad');
  if (!modal) return;

  // Poblar desplegable de formularios / actividades técnicas
  const selectTipo = document.getElementById('modal-act-tipo-select');
  if (selectTipo) {
    selectTipo.innerHTML = generarOpcionesActividades(currentActividadModal);
    selectTipo.value = currentActividadModal;
  }

  // Ocultar etiquetas y badges de detección previa
  window._fechaFijadaPorNombre = null;
  window._tipoFijadoPorNombre = null;

  const tagTipoOcr = document.getElementById('act-tipo-detectado-tag');
  if (tagTipoOcr) tagTipoOcr.style.display = 'none';

  const badgeTipoOcr = document.getElementById('act-tipo-detectado-badge');
  if (badgeTipoOcr) badgeTipoOcr.style.display = 'none';

  const badgeFecha = document.getElementById('act-fecha-detectada-badge');
  if (badgeFecha) {
    badgeFecha.classList.add('hidden');
    badgeFecha.style.display = 'none';
  }

  const badgeOcr = document.getElementById('act-ocr-loading-badge');
  if (badgeOcr) {
    badgeOcr.classList.add('hidden');
    badgeOcr.style.display = 'none';
  }

  const statusAnalisis = document.getElementById('act-file-analisis-status');
  if (statusAnalisis) statusAnalisis.style.display = 'none';

  const estabBadge = document.getElementById('modal-act-estab-badge');
  if (estabBadge) estabBadge.style.display = 'none';

  const progressBox = document.getElementById('upload-progress-box');
  if (progressBox) {
    progressBox.classList.add('hidden');
    progressBox.style.display = 'none';
    progressBox.classList.remove('upload-box-active');
  }
  const progressBar = document.getElementById('upload-progress-bar');
  if (progressBar) {
    progressBar.style.width = '0%';
    progressBar.classList.remove('progress-bar-animated-stripes');
  }
  const btnSubmit = document.getElementById('btn-guardar-actividad');
  if (btnSubmit) {
    btnSubmit.disabled = false;
    btnSubmit.innerHTML = '<i class="fa-solid fa-floppy-disk mr-2"></i>Guardar Actividad';
  }

  const cat = CATALOGO_ACTIVIDADES[currentActividadModal] || {
    id: currentActividadModal,
    nombre: currentActividadModal,
    icono: '📌',
    subtitulo: 'Actividad personalizada'
  };

  actualizarInfoEncabezadoModalActividad(currentActividadModal, est);

  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('act-fecha').value = today;
  document.getElementById('act-preventor').value = localStorage.getItem('hys_ultimo_preventor') || '';

  configurarCamposDinamicosModal(cat, est);
  resetUploaderUI();
  actualizarPreviewNombreArchivo();

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.abrirModalRegistrarActividad = abrirModalRegistrarActividad;

function actualizarInfoEncabezadoModalActividad(actividadId, est) {
  const cat = CATALOGO_ACTIVIDADES[actividadId] || {
    id: actividadId,
    nombre: actividadId,
    icono: '📌',
    subtitulo: 'Actividad técnica'
  };

  const elTit = document.getElementById('modal-act-titulo');
  const elSub = document.getElementById('modal-act-subtitulo');
  const elIco = document.getElementById('modal-act-icono');

  if (elTit) elTit.textContent = `Registrar ${cat.nombre}`;
  if (elSub && est) elSub.textContent = `${est.nombreEstablecimiento} (N° ${est.nroEstab || 'S/N'})`;
  if (elIco) elIco.innerHTML = cat.icono;
}
window.actualizarInfoEncabezadoModalActividad = actualizarInfoEncabezadoModalActividad;

function cambiarActividadEnModal(nuevoTipo, esPorOcr = false) {
  if (!nuevoTipo) return;
  const est = AppState.establecimientoSeleccionado;
  currentActividadModal = nuevoTipo;

  const selectTipo = document.getElementById('modal-act-tipo-select');
  if (selectTipo && selectTipo.value !== nuevoTipo) {
    selectTipo.value = nuevoTipo;
  }

  const cat = CATALOGO_ACTIVIDADES[nuevoTipo] || {
    id: nuevoTipo,
    nombre: nuevoTipo,
    icono: '📌',
    subtitulo: 'Actividad técnica'
  };

  actualizarInfoEncabezadoModalActividad(nuevoTipo, est);
  configurarCamposDinamicosModal(cat, est);
  actualizarPreviewNombreArchivo();

  const tagTipoOcr = document.getElementById('act-tipo-detectado-tag');
  const badgeTipoOcr = document.getElementById('act-tipo-detectado-badge');
  const txtTipoOcr = document.getElementById('act-tipo-detectado-txt');

  if (esPorOcr) {
    if (tagTipoOcr) tagTipoOcr.style.display = 'inline-flex';
    if (badgeTipoOcr && txtTipoOcr) {
      txtTipoOcr.innerHTML = `✨ Formulario detectado por <strong>OCR</strong>: <strong>${escapeHtml(cat.nombre)}</strong>. Si deseas modificarlo, selecciónalo en este desplegable.`;
      badgeTipoOcr.style.display = 'block';
      badgeTipoOcr.style.background = '#FAF5FF';
      badgeTipoOcr.style.borderColor = '#D8B4FE';
      badgeTipoOcr.style.color = '#6B21A8';
    }
  } else {
    if (tagTipoOcr) tagTipoOcr.style.display = 'none';
    if (badgeTipoOcr && txtTipoOcr) {
      txtTipoOcr.innerHTML = `✏️ Formulario seleccionado en desplegable: <strong>${escapeHtml(cat.nombre)}</strong>.`;
      badgeTipoOcr.style.display = 'block';
      badgeTipoOcr.style.background = '#EFF6FF';
      badgeTipoOcr.style.borderColor = '#BFDBFE';
      badgeTipoOcr.style.color = '#1E40AF';
    }
  }
}
window.cambiarActividadEnModal = cambiarActividadEnModal;

function configurarCamposDinamicosModal(cat, est) {
  const container = document.getElementById('campos-dinamicos-actividad');
  if (!container) return;

  container.innerHTML = '';

  if (cat.id === 'constancia_visita') {
    container.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Número o Tipo de Visita *</label>
          <select id="campo-cv-visita" class="input-select text-xs" onchange="actualizarPreviewNombreArchivo()" required>
            <option value="Visita 1">Visita 1 (Relevamiento Inicial)</option>
            <option value="Visita 2">Visita 2 (Seguimiento / Semestral)</option>
            <option value="Visita 3">Visita 3</option>
            <option value="Visita de Seguimiento">Visita de Seguimiento</option>
            <option value="Visita Extraordinaria">Visita Extraordinaria / Auditoría</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Representante Sede (Firmante in situ)</label>
          <input type="text" id="campo-cv-firmante" class="input-text text-xs" placeholder="Ej: Director / Encargado de Sede">
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-1">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Resultado de la Visita</label>
          <select id="campo-cv-estado" class="input-select text-xs">
            <option value="Firmada in situ">Firmada in situ (Conforme)</option>
            <option value="Firmada con Desvíos">Firmada in situ (Con Desvíos Notificados)</option>
            <option value="Completada sin firma">Completada sin firma (Remitida digital)</option>
            <option value="Sede Cerrada">Sede Cerrada / No atendida</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Motivo / Temario de la Visita</label>
          <input type="text" id="campo-cv-motivo" class="input-text text-xs" placeholder="Ej: Relevamiento anual HyS" oninput="actualizarPreviewNombreArchivo()">
        </div>
      </div>
    `;
  } else if (cat.id === 'informe_tecnico') {
    container.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Tipo o Carácter del Informe *</label>
          <select id="campo-informe-tipo" class="input-select text-xs" onchange="actualizarPreviewNombreArchivo()" required>
            <option value="Informe Fotografico">Informe Fotográfico de Relevamiento</option>
            <option value="Fotografico Mejoras">Informe Fotográfico de Desvíos y Mejoras</option>
            <option value="Relevamiento Inicial">Informe de Relevamiento Inicial</option>
            <option value="Seguimiento y Mejoras">Informe de Seguimiento y Mejoras</option>
            <option value="Pericial Siniestro">Informe Pericial / Siniestro</option>
            <option value="Diagnostico Condiciones">Informe Diagnóstico de Condiciones</option>
            <option value="Dictamen Tecnico">Dictamen Técnico Especial</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Instancia / Visita de Referencia</label>
          <input type="text" id="campo-informe-visita-ref" class="input-text text-xs" placeholder="Ej: Visita 1 / Solicitud ART" oninput="actualizarPreviewNombreArchivo()">
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-1">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Conclusión / Dictamen del Informe</label>
          <select id="campo-informe-estado" class="input-select text-xs">
            <option value="Con Desvíos">Con Desvíos (Plan de Acción sugerido)</option>
            <option value="Sin Desvíos">Sin Desvíos (Condiciones adecuadas)</option>
            <option value="En Adecuación">En Adecuación / Seguimiento</option>
            <option value="Informe Notificado">Informe Emitido y Notificado</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Cantidad de Desvíos Detectados</label>
          <input type="number" id="campo-informe-cant-desvios" class="input-text text-xs" placeholder="Ej: 0" min="0">
        </div>
      </div>
    `;
  } else if (cat.id === 'muestra_agua' || cat.id === 'analisis_agua') {
    container.innerHTML = `
      <div class="mb-3">
        <label class="block text-xs font-bold text-slate-700 mb-1">Fase del Relevamiento de Agua:</label>
        <div class="grid grid-cols-2 gap-2 text-xs">
          <label class="flex items-center gap-2 p-2 rounded border border-slate-200 cursor-pointer hover:bg-slate-50">
            <input type="radio" name="agua_fase" value="toma_muestra" ${cat.id === 'muestra_agua' ? 'checked' : ''} onchange="cambiarFaseAgua('toma_muestra')">
            <span>1° Toma de Muestra (In situ)</span>
          </label>
          <label class="flex items-center gap-2 p-2 rounded border border-slate-200 cursor-pointer hover:bg-slate-50">
            <input type="radio" name="agua_fase" value="protocolo_lab" ${cat.id === 'analisis_agua' ? 'checked' : ''} onchange="cambiarFaseAgua('protocolo_lab')">
            <span>2° Protocolo de Laboratorio</span>
          </label>
        </div>
      </div>
      <div id="agua-campos-extra" class="space-y-3"></div>
    `;
    cambiarFaseAgua(cat.id === 'analisis_agua' ? 'protocolo_lab' : 'toma_muestra');
  } else if (cat.id === 'res_886') {
    container.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Puesto de Trabajo Evaluado *</label>
          <input type="text" id="campo-puesto-erg" class="input-text text-xs" placeholder="Ej: Operador de PC / Chofer / Maestranza" oninput="actualizarPreviewNombreArchivo()" required>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Nivel de Riesgo Inicial</label>
          <select id="campo-nivel-erg" class="input-select text-xs">
            <option value="Nivel 1 (Tolerable)">Nivel 1 (Tolerable)</option>
            <option value="Nivel 2 (Moderado)">Nivel 2 (Moderado)</option>
            <option value="Nivel 3 (No Tolerable)">Nivel 3 (No Tolerable - Requiere Adecuación)</option>
          </select>
        </div>
      </div>
    `;
  } else if (cat.id === 'capacitaciones') {
    container.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
        <div class="sm:col-span-2">
          <label class="block text-xs font-bold text-slate-700 mb-1">Tema Dictado *</label>
          <input type="text" id="campo-tema-cap" class="input-text text-xs" placeholder="Ej: Uso seguro de extintores / Ergonomía / Riesgo Eléctrico" oninput="actualizarPreviewNombreArchivo()" required>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Cantidad Asistentes</label>
          <input type="number" id="campo-asistentes-cap" class="input-text text-xs" placeholder="Ej: 15" min="1">
        </div>
      </div>
    `;
  } else if (cat.id === 'medicion_pat') {
    container.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Cantidad de Electrodos/Jabalinas</label>
          <input type="number" id="campo-pat-jabalinas" class="input-text text-xs" placeholder="Ej: 4" min="1" oninput="actualizarPreviewNombreArchivo()">
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Dictamen Técnico</label>
          <select id="campo-pat-dictamen" class="input-select text-xs">
            <option value="Conforme (< 10 Ohms)">Conforme (&lt; 10 Ohms según Res. SRT 900/15)</option>
            <option value="No Conforme (> 10 Ohms)">No Conforme (&gt; 10 Ohms - Requiere Adecuación)</option>
            <option value="Con Observaciones">Con Observaciones (Falta continuidad en masas)</option>
          </select>
        </div>
      </div>
    `;
  } else if (cat.id === 'medicion_ruido' || cat.id === 'medicion_iluminacion') {
    container.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Puntos o Sectores Evaluados</label>
          <input type="text" id="campo-med-puntos" class="input-text text-xs" placeholder="Ej: Talleres / Guardia / Administración" oninput="actualizarPreviewNombreArchivo()">
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Conclusión del Protocolo</label>
          <select id="campo-med-dictamen" class="input-select text-xs">
            <option value="Dentro de los límites legales">Dentro de los límites legales SRT</option>
            <option value="Excede límites normativos">Excede límites normativos</option>
            <option value="Cumplimiento parcial">Cumplimiento parcial</option>
          </select>
        </div>
      </div>
    `;  } else if (cat.id === 'confeccion_rar' || cat.id === 'confeccion_rgrl') {
    // Subida limpia directa sin preguntas adicionales ni selectores de expuestos
    container.innerHTML = '';
  } else if (AppState.customActivities && AppState.customActivities.some(c => c.id === cat.id)) {
    container.innerHTML = `
      <div class="mb-3">
        <label class="block text-xs font-bold text-slate-700 mb-1">Detalle o Descripción de la Actividad</label>
        <input type="text" id="campo-detalle-generico" class="input-text text-xs" placeholder="Ej: Memoria descriptiva / Protocolo especial" oninput="actualizarPreviewNombreArchivo()">
      </div>
    `;
  } else {
    container.innerHTML = '';
  }

  // Ocultar el contenedor si no hay campos adicionales para una subida 100% limpia
  if (!container.innerHTML.trim()) {
    container.style.display = 'none';
  } else {
    container.style.display = 'block';
  }

  actualizarPreviewNombreArchivo();
}

function cambiarFaseAgua(fase) {
  const extra = document.getElementById('agua-campos-extra');
  if (!extra) return;

  if (fase === 'toma_muestra') {
    currentActividadModal = 'muestra_agua';
    extra.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Punto de Muestreo in situ</label>
          <input type="text" id="campo-agua-punto" class="input-text text-xs" placeholder="Ej: Canilla cocina / Tanque de reserva" oninput="actualizarPreviewNombreArchivo()">
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Estado del Proceso</label>
          <select id="campo-agua-estado" class="input-select text-xs">
            <option value="Muestra Tomada (Remitida a Lab)">Muestra Tomada (Remitida a Lab)</option>
            <option value="Muestra Tomada en Espera de Retiro">Muestra Tomada en Espera de Retiro</option>
          </select>
        </div>
      </div>
    `;
  } else {
    currentActividadModal = 'analisis_agua';
    extra.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Laboratorio de Análisis</label>
          <input type="text" id="campo-agua-lab" class="input-text text-xs" placeholder="Ej: Lab. Bromatología / Lab. Central">
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Resultado Bacteriológico</label>
          <select id="campo-agua-res-bac" class="input-select text-xs">
            <option value="APTO">APTO (Potable)</option>
            <option value="NO APTO">NO APTO (Contaminado)</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Resultado Físico-Químico</label>
          <select id="campo-agua-res-fq" class="input-select text-xs">
            <option value="APTO">APTO</option>
            <option value="NO APTO">NO APTO</option>
          </select>
        </div>
      </div>
    `;
  }
}


function obtenerDetalleActualParaCodificacion() {
  if (currentActividadModal === 'confeccion_rar') return 'Nomina';
  if (currentActividadModal === 'confeccion_rgrl') return 'Relevamiento';

  const cvVis = document.getElementById('campo-cv-visita');
  const cvMot = document.getElementById('campo-cv-motivo');
  if (cvVis && cvVis.value.trim()) {
    const mot = cvMot && cvMot.value.trim() ? '_' + cvMot.value.trim() : '';
    return sanitizeText(cvVis.value.trim() + mot);
  }

  const infTipo = document.getElementById('campo-informe-tipo');
  const infRef = document.getElementById('campo-informe-visita-ref');
  if (infTipo && infTipo.value.trim()) {
    const ref = infRef && infRef.value.trim() ? '_' + infRef.value.trim() : '';
    return sanitizeText(infTipo.value.trim() + ref);
  }

  const pErg = document.getElementById('campo-puesto-erg');
  if (pErg && pErg.value.trim()) return pErg.value.trim();

  const tCap = document.getElementById('campo-tema-cap');
  if (tCap && tCap.value.trim()) return tCap.value.trim();

  const aPunto = document.getElementById('campo-agua-punto');
  if (aPunto && aPunto.value.trim()) return aPunto.value.trim();

  const aLab = document.getElementById('campo-agua-lab');
  if (aLab && aLab.value.trim()) return 'Lab_' + aLab.value.trim();

  const mPts = document.getElementById('campo-med-puntos');
  if (mPts && mPts.value.trim()) return mPts.value.trim();

  const fuegoSec = document.getElementById('campo-fuego-sector');
  if (fuegoSec && fuegoSec.value.trim()) return sanitizeText(fuegoSec.value.trim());

  const simTipo = document.getElementById('campo-simulacro-tipo');
  if (simTipo && simTipo.value.trim()) return sanitizeText(simTipo.value.trim());

  const gen = document.getElementById('campo-detalle-generico');
  if (gen && gen.value.trim()) return gen.value.trim();

  return 'Informe';
}

function actualizarPreviewNombreArchivo() {
  const est = AppState.establecimientoSeleccionado;
  if (!est) return;

  const fechaVal = document.getElementById('act-fecha') ? document.getElementById('act-fecha').value : '';
  const detalleVal = obtenerDetalleActualParaCodificacion();
  const ext = archivoSeleccionadoMeta ? archivoSeleccionadoMeta.ext : 'pdf';

  const codigo = generarCodigoArchivo(est.organismo, est.nroEstab, currentActividadModal, fechaVal, detalleVal, ext);

  const prevFileName = document.getElementById('preview-filename') || document.getElementById('modal-act-preview-nombre');
  const prevFolder = document.getElementById('preview-folder');

  if (prevFileName) prevFileName.textContent = codigo;
  if (prevFolder) {
    const orgFolder = est.organismo;
    const estFolder = (est.nroEstab ? `Estab_${est.nroEstab} - ` : '') + est.nombreEstablecimiento;
    prevFolder.textContent = `Drive Raíz / ${orgFolder} / ${estFolder} /`;
  }
}

function resetUploaderUI() {
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');
  const infoBox = document.getElementById('file-selected-info');
  const progressBox = document.getElementById('upload-progress-box');
  const btnSubmit = document.getElementById('btn-guardar-actividad');
  const badgeFecha = document.getElementById('act-fecha-detectada-badge');
  const badgeOcr = document.getElementById('act-ocr-loading-badge');
  const badgeTipoOcr = document.getElementById('act-tipo-detectado-badge');
  const tagTipoOcr = document.getElementById('act-tipo-detectado-tag');

  if (fileInput) fileInput.value = '';
  if (infoBox) {
    infoBox.classList.add('hidden');
    infoBox.style.display = 'none';
  }
  if (progressBox) {
    progressBox.classList.add('hidden');
    progressBox.style.display = 'none';
  }
  if (dropzone) {
    dropzone.classList.remove('hidden');
    dropzone.style.display = 'block';
  }
  if (badgeFecha) {
    badgeFecha.classList.add('hidden');
    badgeFecha.style.display = 'none';
  }
  if (badgeOcr) {
    badgeOcr.classList.add('hidden');
    badgeOcr.style.display = 'none';
  }
  if (badgeTipoOcr) badgeTipoOcr.style.display = 'none';
  if (tagTipoOcr) tagTipoOcr.style.display = 'none';
  if (btnSubmit) {
    btnSubmit.disabled = false;
    btnSubmit.innerHTML = '<i class="fa-solid fa-floppy-disk mr-2"></i>Guardar Actividad';
  }
}

function setupEventListeners() {
  // Filtros Vista 1 (Ficha)
  const searchInput = document.getElementById('buscar-establecimiento');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      AppState.filtroTexto = e.target.value;
      renderListaEstablecimientos();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstRow = document.querySelector('#tabla-sedes-body tr.sede-row');
        if (firstRow && firstRow.dataset.estId) {
          seleccionarEstablecimiento(firstRow.dataset.estId);
          mostrarToast(`Sede seleccionada: ${firstRow.querySelector('strong')?.textContent || firstRow.dataset.estId}`);
        }
      }
    });
  }

  const orgSelect = document.getElementById('filtro-organismo');
  if (orgSelect) {
    orgSelect.addEventListener('change', (e) => {
      AppState.filtroOrganismo = e.target.value;
      renderListaEstablecimientos();
    });
  }

  const locSelect = document.getElementById('filtro-localidad');
  if (locSelect) {
    locSelect.addEventListener('change', (e) => {
      AppState.filtroLocalidad = e.target.value;
      renderListaEstablecimientos();
    });
  }

  const supSelect = document.getElementById('filtro-superficie');
  if (supSelect) {
    supSelect.addEventListener('change', (e) => {
      AppState.filtroSuperficie = e.target.value;
      renderListaEstablecimientos();
    });
  }

  const mesSelect = document.getElementById('filtro-mes');
  if (mesSelect) {
    mesSelect.addEventListener('change', (e) => {
      AppState.filtroMes = e.target.value || 'todos';
      renderListaEstablecimientos();
    });
  }

  const estadoActSelect = document.getElementById('filtro-estado-actividad');
  if (estadoActSelect) {
    estadoActSelect.addEventListener('change', (e) => {
      AppState.filtroEstadoActividad = e.target.value;
      renderListaEstablecimientos();
    });
  }

  const chkSoloAct = document.getElementById('filtro-solo-con-actividad');
  if (chkSoloAct) {
    chkSoloAct.addEventListener('change', (e) => {
      AppState.filtroSoloConActividad = e.target.checked;
      const chkChip = document.getElementById('filtro-solo-con-actividad-chip');
      if (chkChip) chkChip.checked = e.target.checked;
      renderListaEstablecimientos();
    });
  }
  const chkSoloActChip = document.getElementById('filtro-solo-con-actividad-chip');
  if (chkSoloActChip) {
    chkSoloActChip.addEventListener('change', (e) => {
      AppState.filtroSoloConActividad = e.target.checked;
      const chkMain = document.getElementById('filtro-solo-con-actividad');
      if (chkMain) chkMain.checked = e.target.checked;
      renderListaEstablecimientos();
    });
  }

  // Filtros Vista 2 (Matriz)
  const anioSelect = document.getElementById('matriz-filtro-anio');
  if (anioSelect) {
    anioSelect.addEventListener('change', (e) => {
      AppState.matrizAnio = e.target.value;
      actualizarSelectorMesesMatriz();
      renderMatrizAnual();
    });
  }

  const matrizMesSelect = document.getElementById('matriz-filtro-mes');
  if (matrizMesSelect) {
    matrizMesSelect.addEventListener('change', (e) => {
      AppState.matrizMes = e.target.value || 'todos';
      renderMatrizAnual();
    });
  }

  const matrizOrgSelect = document.getElementById('matriz-filtro-org');
  if (matrizOrgSelect) {
    matrizOrgSelect.addEventListener('change', (e) => {
      AppState.matrizFiltroOrg = e.target.value;
      renderMatrizAnual();
    });
  }

  const matrizLocSelect = document.getElementById('matriz-filtro-loc');
  if (matrizLocSelect) {
    matrizLocSelect.addEventListener('change', (e) => {
      AppState.matrizFiltroLoc = e.target.value;
      renderMatrizAnual();
    });
  }

  const matrizSearch = document.getElementById('matriz-buscar-texto');
  if (matrizSearch) {
    matrizSearch.addEventListener('input', (e) => {
      AppState.matrizFiltroTexto = e.target.value;
      renderMatrizAnual();
    });
  }

  const matrizDocsSelect = document.getElementById('matriz-filtro-docs');
  if (matrizDocsSelect) {
    matrizDocsSelect.addEventListener('change', (e) => {
      AppState.matrizFiltroDocs = e.target.value;
      renderMatrizAnual();
    });
  }

  // Filtros Vista 3 (Repositorio)
  const repoSearch = document.getElementById('repo-buscar-texto');
  if (repoSearch) {
    repoSearch.addEventListener('input', (e) => {
      AppState.repoFiltroTexto = e.target.value;
      renderRepositorioGlobal();
    });
  }

  const repoOrg = document.getElementById('repo-filtro-org');
  if (repoOrg) {
    repoOrg.addEventListener('change', (e) => {
      AppState.repoFiltroOrg = e.target.value;
      renderRepositorioGlobal();
    });
  }

  const repoAct = document.getElementById('repo-filtro-act');
  if (repoAct) {
    repoAct.addEventListener('change', (e) => {
      AppState.repoFiltroAct = e.target.value;
      renderRepositorioGlobal(false);
    });
  }

  const repoMes = document.getElementById('repo-filtro-mes');
  if (repoMes) {
    repoMes.addEventListener('change', (e) => {
      AppState.repoFiltroMes = e.target.value;
      renderRepositorioGlobal(false);
      actualizarBotonCarpetaMes();
    });
  }


  // Uploader Drag and Drop
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');

  if (dropzone && fileInput) {
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('border-blue-500', 'bg-blue-50/50');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('border-blue-500', 'bg-blue-50/50');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('border-blue-500', 'bg-blue-50/50');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        procesarArchivoSeleccionado(e.dataTransfer.files[0]);
      }
    });

    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        procesarArchivoSeleccionado(e.target.files[0]);
      }
    });
  }

  // Listener para cambios manuales en la fecha de la actividad
  const inputFecha = document.getElementById('act-fecha');
  if (inputFecha) {
    inputFecha.addEventListener('change', () => {
      const badge = document.getElementById('act-fecha-detectada-badge');
      const badgeTxt = document.getElementById('act-fecha-detectada-txt');
      if (inputFecha.value && badge && badgeTxt) {
        const partes = inputFecha.value.split('-');
        if (partes.length === 3) {
          const fechaFmt = `${partes[2]}/${partes[1]}/${partes[0]}`;
          badge.className = 'mt-1.5 p-1.5 px-2 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-800 flex items-center justify-between gap-1 transition';
          badgeTxt.innerHTML = `✏️ Fecha seleccionada: <strong>${fechaFmt}</strong>.`;
          badge.classList.remove('hidden');
        }
      }
    });
  }
}

function procesarArchivoSeleccionado(file) {
  if (!file) return;

  const maxMb = 25;
  if (file.size > maxMb * 1024 * 1024) {
    alert(`⚠️ El archivo pesa ${(file.size / (1024 * 1024)).toFixed(1)} MB. El límite recomendado para subida a Google Apps Script es de ${maxMb} MB. Si es posible, comprime el PDF antes de subirlo.`);
  }

  let ext = 'pdf';
  if (file.name.lastIndexOf('.') !== -1) {
    ext = file.name.substring(file.name.lastIndexOf('.') + 1).toLowerCase();
  }

  archivoSeleccionadoMeta = {
    originalName: file.name,
    size: file.size,
    type: file.type || 'application/pdf',
    ext: ext,
    file: file,
    previewUrl: null,
    numPages: 0
  };
  window._archivoIndividualFile = file;
  window._archivoIndividualPreviewUrl = null;
  if (window._archivoIndividualBlobUrl) {
    try { URL.revokeObjectURL(window._archivoIndividualBlobUrl); } catch (e) {}
    window._archivoIndividualBlobUrl = null;
  }
  const blobUrlInd = URL.createObjectURL(file);
  window._archivoIndividualBlobUrl = blobUrlInd;
  const esImgInd = Boolean((file.type && file.type.startsWith('image/')) || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext));

  window._fechaFijadaPorNombre = null;
  window._tipoFijadoPorNombre = null;

  mostrarArchivoSeleccionadoUI(file);
  mostrarPreviewIndividualLegajo(blobUrlInd, file.name, esImgInd);

  // 1. ANÁLISIS DE ALTA PRIORIDAD: METADATOS DEL NOMBRE DE ARCHIVO
  const metaNombre = extraerMetadataDeNombreArchivo(file.name);

  // A. Reconocimiento de Sede / N° Establecimiento desde el nombre (ej: POL_040, 058, Estab 40)
  const estabBadge = document.getElementById('modal-act-estab-badge');
  if (metaNombre && metaNombre.nroEstab) {
    const estActual = AppState.establecimientoSeleccionado;
    const nroActual = estActual && estActual.nroEstab ? String(parseInt(estActual.nroEstab, 10)) : null;
    const nroDetectado = metaNombre.nroEstab;

    if (nroActual && nroActual === nroDetectado) {
      if (estabBadge) {
        estabBadge.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-600 mr-1"></i> Sede #${metaNombre.nroEstab} verificada con archivo`;
        estabBadge.style.display = 'inline-flex';
      }
    } else {
      const matchEst = buscarEstablecimientoPorNro(metaNombre.nroEstab, estActual ? estActual.organismo : null);
      if (matchEst) {
        const nomOrg = matchEst.organismo || '';
        const nomSede = matchEst.nombreEstablecimiento || '';
        const cambiar = confirm(`📄 En el nombre del archivo se detectó la sede #${metaNombre.nroEstab}:\n"${nomSede}" (${nomOrg})\n\n¿Deseas asignar y guardar la actividad en esta sede?`);
        if (cambiar) {
          seleccionarEstablecimiento(matchEst.id);
          actualizarInfoEncabezadoModalActividad(currentActividadModal, matchEst);
          if (estabBadge) {
            estabBadge.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-600 mr-1"></i> Sede reasignada a #${metaNombre.nroEstab}`;
            estabBadge.style.display = 'inline-flex';
          }
          mostrarToast(`✓ Sede cambiada a #${metaNombre.nroEstab} (${matchEst.organismo})`);
        }
      }
    }
  }

  // B. Reconocimiento de Formulario / Actividad desde el nombre
  if (metaNombre && metaNombre.tipoActividad) {
    window._tipoFijadoPorNombre = metaNombre.tipoActividad.id;
    cambiarActividadEnModal(metaNombre.tipoActividad.id, true /* detectado */);
    const badgeTipo = document.getElementById('act-tipo-detectado-badge');
    const badgeTipoTxt = document.getElementById('act-tipo-detectado-txt');
    const tagTipo = document.getElementById('act-tipo-detectado-tag');
    if (tagTipo) {
      tagTipo.innerHTML = `<i class="fa-solid fa-file mr-1"></i> Detectado por nombre`;
      tagTipo.style.display = 'inline-flex';
    }
    if (badgeTipo && badgeTipoTxt) {
      badgeTipoTxt.innerHTML = `Formulario detectado en nombre de archivo: <strong>${metaNombre.tipoActividad.nombre}</strong>`;
      badgeTipo.style.display = 'block';
    }
    mostrarToast(`✨ Formulario detectado por nombre: ${metaNombre.tipoActividad.nombre}`);
  }

  // C. Reconocimiento de Fecha desde el nombre
  if (metaNombre && metaNombre.fechaIso) {
    window._fechaFijadaPorNombre = metaNombre.fechaIso;
    const inputFecha = document.getElementById('act-fecha');
    const badgeFecha = document.getElementById('act-fecha-detectada-badge');
    const badgeFechaTxt = document.getElementById('act-fecha-detectada-txt');
    if (inputFecha) inputFecha.value = metaNombre.fechaIso;
    if (badgeFecha && badgeFechaTxt) {
      badgeFecha.className = 'mt-1.5 p-1.5 px-2 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-800 flex items-center justify-between gap-1 transition';
      badgeFecha.style.display = 'flex';
      badgeFechaTxt.innerHTML = `📅 Fecha detectada del nombre: <strong>${metaNombre.fechaDdmmaaa}</strong> (Prioridad alta)`;
      badgeFecha.classList.remove('hidden');
    }
    mostrarToast(`📅 Fecha detectada por nombre: ${metaNombre.fechaDdmmaaa}`);
  }

  actualizarPreviewNombreArchivo();

  // Mostrar estado animado de lectura / OCR
  const statusBox = document.getElementById('act-file-analisis-status');
  const statusTxt = document.getElementById('act-file-analisis-txt');
  const statusIcon = document.getElementById('act-file-analisis-icon');
  if (statusBox) {
    statusBox.style.display = 'flex';
    if (statusTxt) statusTxt.textContent = 'Leyendo archivo y analizando contenido con OCR...';
    if (statusIcon) statusIcon.className = 'fa-solid fa-circle-notch fa-spin text-blue-600';
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const result = e.target.result;
    const commaIndex = result.indexOf(',');
    archivoSeleccionadoBase64 = commaIndex !== -1 ? result.substring(commaIndex + 1) : result;

    actualizarPreviewNombreArchivo();

    // Si aún no teníamos fecha del nombre, analizar metadatos PDF
    if (!window._fechaFijadaPorNombre) {
      analizarYCargarFechaArchivo(file, archivoSeleccionadoBase64);
    }

    // 2. Análisis profundo por OCR / texto en el interior del documento
    try {
      let arrayBuffer = null;
      if (typeof file.arrayBuffer === 'function') {
        arrayBuffer = await file.arrayBuffer();
      }
      await procesarOcrYTextoDeArchivo(file, arrayBuffer);
    } catch (errOcr) {
      console.warn('Aviso OCR:', errOcr);
    } finally {
      if (statusBox) {
        if (statusTxt) statusTxt.textContent = 'Archivo leído y analizado correctamente';
        if (statusIcon) statusIcon.className = 'fa-solid fa-circle-check text-emerald-600';
        setTimeout(() => {
          if (statusBox) statusBox.style.display = 'none';
        }, 4500);
      }
    }
  };
  reader.readAsDataURL(file);
}

function mostrarArchivoSeleccionadoUI(file) {
  const dropzone = document.getElementById('dropzone');
  const infoBox = document.getElementById('file-selected-info');
  const nameLabel = document.getElementById('file-name-display') || document.getElementById('file-info-name');
  const sizeLabel = document.getElementById('file-size-display') || document.getElementById('file-info-size');

  if (dropzone) {
    dropzone.classList.add('hidden');
    dropzone.style.display = 'none';
  }
  if (infoBox) {
    infoBox.classList.remove('hidden');
    infoBox.style.display = 'flex';
  }

  if (nameLabel) nameLabel.textContent = file.name;
  if (sizeLabel) sizeLabel.textContent = `${(file.size / 1024).toFixed(1)} KB`;
}

function quitarArchivoSeleccionado() {
  archivoSeleccionadoBase64 = null;
  archivoSeleccionadoMeta = null;
  limpiarPreviewIndividualLegajo();
  resetUploaderUI();
  actualizarPreviewNombreArchivo();
}

function cerrarModal(modalId) {
  const m = document.getElementById(modalId);
  if (m) m.classList.add('hidden');
  if (modalId === 'modal-registro-actividad') {
    resetUploaderUI();
    limpiarPreviewIndividualLegajo();
    archivoSeleccionadoBase64 = null;
    archivoSeleccionadoMeta = null;
  }
}

/**
 * Decodifica de forma segura un fragmento inicial de un string Base64 a texto ASCII/Latin-1
 */
function decodificarFragmentoBase64(base64Str, maxChars = 120000) {
  if (!base64Str) return '';
  try {
    const end = Math.min(base64Str.length, maxChars);
    const validLen = end - (end % 4);
    if (validLen <= 0) return '';
    return atob(base64Str.substring(0, validLen));
  } catch (err) {
    return '';
  }
}

/**
 * Decodifica de forma segura la cola final de un string Base64 (útil para trailers y metadatos de PDF)
 */
function decodificarColaBase64(base64Str, maxChars = 40000) {
  if (!base64Str) return '';
  try {
    const start = Math.max(0, base64Str.length - maxChars);
    const alignedStart = start - (start % 4);
    const chunk = base64Str.substring(alignedStart);
    const validLen = chunk.length - (chunk.length % 4);
    if (validLen <= 0) return '';
    return atob(chunk.substring(0, validLen));
  } catch (err) {
    return '';
  }
}

/**
 * Extrae metadatos estructurados directamente del nombre del archivo:
 * - Número de establecimiento (ej: POL_040, 058, Estab 40, SEDE_040, 40_CV)
 * - Tipo de documento/actividad (ej: CV, FOTO, INF, ILUM, RUIDO, PAT, AGUA, etc.)
 * - Fecha técnica (ej: 20261029, 29-10-2026, 29_10_26, 2026-10-29, etc.)
 */
function extraerMetadataDeNombreArchivo(nombreArchivo) {
  if (!nombreArchivo) return { nroEstab: null, nroEstabPad: null, tipoActividad: null, fechaIso: null, fechaDdmmaaa: null };

  const raw = String(nombreArchivo).trim();
  const sinExt = raw.replace(/\.[a-zA-Z0-9]+$/i, '');
  const clean = sinExt.replace(/[\s\-_.]+/g, '_');

  // A. EXTRACCIÓN DE FECHA DEL NOMBRE
  let fechaIso = null;
  let fechaDdmmaaa = null;

  // 1. Patrón Compacto: YYYYMMDD (ej: 20261029)
  let m = sinExt.match(/\b(202[0-9])(0[1-9]|1[0-2])([0-2][0-9]|3[01])\b/);
  if (m) {
    fechaIso = `${m[1]}-${m[2]}-${m[3]}`;
    fechaDdmmaaa = `${m[3]}/${m[2]}/${m[1]}`;
  }

  // 2. Patrón ISO: YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD
  if (!fechaIso) {
    m = sinExt.match(/(202[0-9])[-_./\s](0[1-9]|1[0-2])[-_./\s]([0-2][0-9]|3[01])/);
    if (m) {
      fechaIso = `${m[1]}-${m[2]}-${m[3]}`;
      fechaDdmmaaa = `${m[3]}/${m[2]}/${m[1]}`;
    }
  }

  // 3. Patrón Latino: DD-MM-YYYY / DD_MM_YYYY / DD.MM.YYYY
  if (!fechaIso) {
    m = sinExt.match(/([0-2]?[0-9]|3[01])[-_./\s](0?[1-9]|1[0-2])[-_./\s](202[0-9])/);
    if (m) {
      const d = m[1].padStart(2, '0');
      const mo = m[2].padStart(2, '0');
      fechaIso = `${m[3]}-${mo}-${d}`;
      fechaDdmmaaa = `${d}/${mo}/${m[3]}`;
    }
  }

  // 4. Patrón Corto: DD-MM-YY (ej: 29-10-26 o 29_10_26)
  if (!fechaIso) {
    m = sinExt.match(/([0-2]?[0-9]|3[01])[-_./\s](0?[1-9]|1[0-2])[-_./\s](2[4-9])\b/);
    if (m) {
      const d = m[1].padStart(2, '0');
      const mo = m[2].padStart(2, '0');
      fechaIso = `20${m[3]}-${mo}-${d}`;
      fechaDdmmaaa = `${d}/${mo}/20${m[3]}`;
    }
  }

  // 5. Patrón Compacto Latino: DDMMYYYY (ej: 29102026)
  if (!fechaIso) {
    m = sinExt.match(/\b([0-2][0-9]|3[01])(0[1-9]|1[0-2])(202[0-9])\b/);
    if (m) {
      fechaIso = `${m[3]}-${m[2]}-${m[1]}`;
      fechaDdmmaaa = `${m[1]}/${m[2]}/${m[3]}`;
    }
  }

  // 6. Mes en texto en nombre: ej "29 de octubre 2026", "29_oct_2026", "octubre_2026"
  if (!fechaIso) {
    const meses = {
      enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06',
      julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10',
      noviembre: '11', diciembre: '12',
      ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
      jul: '07', ago: '08', sep: '09', set: '09', oct: '10', nov: '11', dic: '12'
    };
    m = sinExt.match(/([0-2]?[0-9]|3[01])?[-_\s]*(?:de[-_\s]*)?([a-zA-Z]{3,10})[-_\s]*(?:de[-_\s]*)?(202[0-9])/i);
    if (m && meses[m[2].toLowerCase()]) {
      const d = m[1] ? m[1].padStart(2, '0') : '01';
      const mo = meses[m[2].toLowerCase()];
      fechaIso = `${m[3]}-${mo}-${d}`;
      fechaDdmmaaa = `${d}/${mo}/${m[3]}`;
    }
  }

  // B. EXTRACCIÓN DE NÚMERO DE ESTABLECIMIENTO DEL NOMBRE
  let nroEstab = null;
  // B1. Prefijos comunes de sede/organismo: POL_040, POL-040, POL 40, ESTAB_40, EST_040, SEDE_040, ESC_040, etc.
  let mEst = sinExt.match(/(?:estab|est|sede|pol|policia|esc|escuela|org)[_\s\-\.#]*0*([0-9]{1,4})\b/i);
  if (mEst) {
    nroEstab = String(parseInt(mEst[1], 10));
  }
  // B2. Con CUIT: 30671198081_040...
  if (!nroEstab) {
    mEst = sinExt.match(/30\d{9}[_\s\-\.#]+0*([0-9]{1,4})\b/);
    if (mEst) {
      nroEstab = String(parseInt(mEst[1], 10));
    }
  }
  // B3. Al inicio del nombre seguido de guión o barra baja: 040_CV... o 40-FOTO...
  if (!nroEstab) {
    mEst = sinExt.match(/^0*([0-9]{1,4})[_\-\s]+[A-Za-z]/);
    if (mEst) {
      nroEstab = String(parseInt(mEst[1], 10));
    }
  }
  // B4. Entre delimitadores: ej _040_ o _40_
  if (!nroEstab && typeof AppState !== 'undefined' && AppState && AppState.establecimientos) {
    const tokens = clean.split('_');
    for (const tok of tokens) {
      if (/^\d{1,4}$/.test(tok)) {
        const num = parseInt(tok, 10);
        if (num >= 2020 && num <= 2035) continue; // Descartar años
        if (num > 0) {
          const existe = Object.values(AppState.establecimientos).some(e => parseInt(e.nroEstab, 10) === num);
          if (existe) {
            nroEstab = String(num);
            break;
          }
        }
      }
    }
  }

  // C. EXTRACCIÓN DE TIPO DE DOCUMENTO / ACTIVIDAD DEL NOMBRE
  const tipoActividad = detectarTipoActividadDeTexto('', sinExt);

  return {
    nroEstab: nroEstab,
    nroEstabPad: nroEstab ? nroEstab.padStart(3, '0') : null,
    tipoActividad: tipoActividad,
    fechaIso: fechaIso,
    fechaDdmmaaa: fechaDdmmaaa,
    origen: 'nombre del archivo'
  };
}
window.extraerMetadataDeNombreArchivo = extraerMetadataDeNombreArchivo;

function buscarEstablecimientoPorNro(nroEstab, organismoPreferido = null) {
  if (!nroEstab || typeof AppState === 'undefined' || !AppState || !AppState.establecimientos) return null;
  const numBuscado = parseInt(nroEstab, 10);
  if (isNaN(numBuscado)) return null;

  const todos = Object.values(AppState.establecimientos);
  
  // 1. Buscar coincidencia exacta dentro del organismo preferido
  if (organismoPreferido) {
    const matchOrg = todos.find(e => parseInt(e.nroEstab, 10) === numBuscado && e.organismo === organismoPreferido);
    if (matchOrg) return matchOrg;
  }

  // 2. Si la sede actualmente activa coincide con el número, priorizarla
  if (AppState.establecimientoSeleccionado && parseInt(AppState.establecimientoSeleccionado.nroEstab, 10) === numBuscado) {
    return AppState.establecimientoSeleccionado;
  }

  // 3. Si no, buscar en todos los establecimientos
  const coincidencias = todos.filter(e => parseInt(e.nroEstab, 10) === numBuscado);
  if (coincidencias.length > 0) {
    return coincidencias[0];
  }

  return null;
}
window.buscarEstablecimientoPorNro = buscarEstablecimientoPorNro;

/**
 * Analiza el nombre, contenido y metadatos del archivo para extraer la fecha técnica del documento
 */
function extraerFechaDeArchivo(file, base64Str) {
  const nombre = file && file.name ? file.name : '';

  // 1. ANÁLISIS DEL NOMBRE DEL ARCHIVO (MÁXIMA PRIORIDAD)
  if (nombre) {
    const metaNombre = extraerMetadataDeNombreArchivo(nombre);
    if (metaNombre && metaNombre.fechaIso) {
      return { fecha: metaNombre.fechaIso, origen: 'nombre del archivo' };
    }
  }

  // 2. ANÁLISIS DEL CONTENIDO Y METADATOS INTERNOS DEL ARCHIVO
  if (base64Str) {
    const headerText = decodificarFragmentoBase64(base64Str, 120000);
    const trailerText = decodificarColaBase64(base64Str, 40000);
    const sample = headerText + '\n' + trailerText;

    // A. Metadatos directos de PDF: /CreationDate (D:YYYYMMDD...) o /ModDate
    let mPdf = sample.match(/\/(?:CreationDate|ModDate)\s*\(\s*D:?(202[0-9])(0[1-9]|1[0-2])([0-2][0-9]|3[01])/i);
    if (mPdf) {
      return { fecha: `${mPdf[1]}-${mPdf[2]}-${mPdf[3]}`, origen: 'metadatos PDF' };
    }

    // B. Buscar fecha técnica en el texto interior con algoritmo robusto
    const fDoc = buscarFechasEnTexto(sample);
    if (fDoc) {
      return { fecha: fDoc, origen: 'texto del documento' };
    }
  }

  return null;
}

/**
 * Ejecuta el análisis inteligente del archivo y auto-completa el campo de fecha,
 * dejando habilitada la opción de modificarla libremente.
 */
function analizarYCargarFechaArchivo(file, base64Str) {
  const detectado = extraerFechaDeArchivo(file, base64Str);
  const inputFecha = document.getElementById('act-fecha');
  const badge = document.getElementById('act-fecha-detectada-badge');
  const badgeTxt = document.getElementById('act-fecha-detectada-txt');

  if (!inputFecha) return;

  if (detectado && detectado.fecha) {
    inputFecha.value = detectado.fecha;
    actualizarPreviewNombreArchivo();

    if (badge && badgeTxt) {
      const partes = detectado.fecha.split('-');
      const fechaFmt = `${partes[2]}/${partes[1]}/${partes[0]}`;
      badge.className = 'mt-1.5 p-1.5 px-2 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-800 flex items-center justify-between gap-1 transition';
      badgeTxt.innerHTML = `✨ Fecha detectada (${detectado.origen}): <strong>${fechaFmt}</strong>. Puedes modificarla si lo deseas.`;
      badge.classList.remove('hidden');
      badge.style.display = 'flex';
    }
    mostrarToast(`✨ Fecha detectada del documento: ${detectado.fecha}`);
  }
}

/**
 * Permite al usuario volver a la fecha de hoy con un solo clic si lo prefiere.
 */
function restablecerFechaHoy() {
  const inputFecha = document.getElementById('act-fecha');
  const badge = document.getElementById('act-fecha-detectada-badge');
  const ocrBadge = document.getElementById('act-ocr-loading-badge');
  window._fechaFijadaPorNombre = null;
  if (inputFecha) {
    inputFecha.value = new Date().toISOString().slice(0, 10);
    actualizarPreviewNombreArchivo();
  }
  if (badge) badge.classList.add('hidden');
  if (ocrBadge) ocrBadge.classList.add('hidden');
  mostrarToast('📅 Fecha restablecida a hoy.');
}
window.restablecerFechaHoy = restablecerFechaHoy;

/**
 * Busca fechas técnicas válidas dentro de un texto extraído por OCR o capa digital de PDF.
 * Especialmente optimizado para fechas manuscritas con confusiones de OCR comunes (O->0, l/I->1, S->5, etc.)
 * y prevención de falsos positivos en números de decretos y resoluciones.
 */
function buscarFechasEnTexto(fullText) {
  if (!fullText) return null;

  const meses = {
    enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06',
    julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10',
    noviembre: '11', diciembre: '12',
    ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
    jul: '07', ago: '08', sep: '09', set: '09', oct: '10', nov: '11', dic: '12'
  };

  // Normalizar caracteres generales
  let clean = String(fullText)
    .replace(/\r/g, ' ')
    .replace(/\n+/g, ' ')
    .replace(/[—_]/g, '-');

  // 1. ZONA CONTEXTUAL DE FECHA MANUSCRITA:
  // Busca las palabras clave típicas de formularios: fecha, visita, relevamiento, acta, dia, recorrida
  const contextRegex = /(?:fecha|visita|relevamiento|acta|inspecci[oó]n|d[ií]a|servicio|recorrida|emisi[oó]n|constancia)[^a-zA-Z0-9]{0,25}([^\n\r]{4,45})/gi;
  let contextMatch;
  while ((contextMatch = contextRegex.exec(clean)) !== null) {
    let snippet = contextMatch[1];

    // Corregir sustituciones habituales de OCR manuscrito en fragmentos de fecha
    let normSnippet = snippet
      .replace(/([0-9\/\-\.\s])[Oo]([0-9\/\-\.\s])/g, '$10$2')
      .replace(/([0-9\/\-\.\s])[lI|!]([0-9\/\-\.\s])/g, '$11$2')
      .replace(/([0-9\/\-\.\s])[Ss]([0-9\/\-\.\s])/g, '$15$2')
      .replace(/([0-9\/\-\.\s])[Bb]([0-9\/\-\.\s])/g, '$18$2')
      .replace(/([0-9\/\-\.\s])[Zz]([0-9\/\-\.\s])/g, '$12$2');

    // Descartar citas a normativas: 84/12, 85/12, 351/79, 900/15, 886/15
    if (/res(?:oluci[oó]n)?\.?\s*(?:84|85|900|886|351|463|1338)/i.test(snippet)) {
      continue;
    }

    // A. Formato numérico DD / MM / YYYY o DD / MM / YY con separadores flexibles
    const mNum = normSnippet.match(/(?:^|[^\d])([0-3]?\d)\s*[\/\-\.\|\s]\s*(0?[1-9]|1[0-2])\s*[\/\-\.\|\s]\s*(202[0-9]|2[4-9])\b/);
    if (mNum) {
      const d = mNum[1].padStart(2, '0');
      const m = mNum[2].padStart(2, '0');
      let y = mNum[3];
      if (y.length === 2) y = '20' + y;
      const dayNum = parseInt(d, 10);
      const monthNum = parseInt(m, 10);
      if (dayNum >= 1 && dayNum <= 31 && monthNum >= 1 && monthNum <= 12) {
        return `${y}-${m}-${d}`;
      }
    }

    // B. Formato de casilleros manuscritos: dígitos separados por espacios (ej: 2 9 / 1 0 / 2 6)
    const mSpaced = normSnippet.match(/(?:^|[^\d])([0-3])\s+([0-9])\s*[\/\-\.\|\s]\s*([0-1])\s+([0-9])\s*[\/\-\.\|\s]\s*(2\s*0\s*2\s*[0-9]|2\s*[4-9])\b/);
    if (mSpaced) {
      const d = (mSpaced[1] + mSpaced[2]).padStart(2, '0');
      const m = (mSpaced[3] + mSpaced[4]).padStart(2, '0');
      let y = mSpaced[5].replace(/\s+/g, '');
      if (y.length === 2) y = '20' + y;
      const dayNum = parseInt(d, 10);
      const monthNum = parseInt(m, 10);
      if (dayNum >= 1 && dayNum <= 31 && monthNum >= 1 && monthNum <= 12) {
        return `${y}-${m}-${d}`;
      }
    }
  }

  // 2. PATRÓN EN LETRAS: "29 de octubre de 2026" o "29 de octubre 2026"
  const regexLetras = /([0-2]?[0-9]|3[01])\s+(?:d[ií]as\s+del\s+mes\s+de|de)\s+([a-zA-Z]{3,12})\s+(?:del?\s+)?(?:a[ñn]o\s+)?(202[0-9]|2[4-9])/i;
  let match = clean.match(regexLetras);
  if (match && meses[match[2].toLowerCase()]) {
    const d = match[1].padStart(2, '0');
    const m = meses[match[2].toLowerCase()];
    let y = match[3];
    if (y.length === 2) y = '20' + y;
    return `${y}-${m}-${d}`;
  }

  // 3. PATRÓN NUMÉRICO GENERAL DD/MM/AAAA (filtrando resoluciones y normativas)
  const regexNum = /\b([0-2]?[0-9]|3[01])[\/\-\.](0?[1-9]|1[0-2])[\/\-\.](202[0-9]|2[4-9])\b/g;
  while ((match = regexNum.exec(clean)) !== null) {
    const d = match[1].padStart(2, '0');
    const m = match[2].padStart(2, '0');
    let y = match[3];
    if (y.length === 2) y = '20' + y;

    // Verificar texto previo para no capturar leyes, decretos o resoluciones
    const prevText = clean.substring(Math.max(0, match.index - 25), match.index).toLowerCase();
    if (prevText.includes('ley') || prevText.includes('dec') || prevText.includes('res') || prevText.includes('cuit')) {
      continue;
    }

    const dayNum = parseInt(d, 10);
    const monthNum = parseInt(m, 10);
    if (dayNum >= 1 && dayNum <= 31 && monthNum >= 1 && monthNum <= 12) {
      return `${y}-${m}-${d}`;
    }
  }

  return null;
}

/**
 * Procesa el interior del documento (PDF o Imagen) mediante extracción de texto digital y OCR (Tesseract.js)
 */
async function procesarOcrYTextoDeArchivo(file, arrayBuffer) {
  const loadingBadge = document.getElementById('act-ocr-loading-badge');
  const loadingTxt = document.getElementById('act-ocr-loading-txt');
  const badge = document.getElementById('act-fecha-detectada-badge');
  const badgeTxt = document.getElementById('act-fecha-detectada-txt');
  const inputFecha = document.getElementById('act-fecha');

  let fechaEncontrada = null;
  let tipoEncontrado = null;
  let origenOcr = '';
  let fullExtractedText = '';
  let numPages = 0;
  let usadoGemini = false;
  let geminiMotivo = '';

  try {
    const isPdf = (file.type === 'application/pdf') || (file.name && file.name.toLowerCase().endsWith('.pdf'));
    const isImage = (file.type && file.type.startsWith('image/')) || (file.name && /\.(jpg|jpeg|png|webp|bmp)$/i.test(file.name));

    if (loadingBadge) {
      loadingBadge.classList.remove('hidden');
      loadingBadge.style.display = 'flex';
    }

    // 0. Detectar cantidad de páginas si es PDF (muy rápido) y consultar primero a Gemini IA
    let pdfDocCached = null;
    if (isPdf && arrayBuffer && window.pdfjsLib) {
      try {
        const typedArray = new Uint8Array(arrayBuffer);
        pdfDocCached = await pdfjsLib.getDocument({ data: typedArray }).promise;
        numPages = pdfDocCached.numPages || 0;
      } catch (ePdfCount) {
        console.warn('Aviso al contar páginas PDF:', ePdfCount);
      }
    }

    if (typeof archivoSeleccionadoBase64 === 'string' && archivoSeleccionadoBase64) {
      if (loadingTxt) loadingTxt.textContent = 'Analizando documento con Gemini IA (tipo y fecha)...';
      const mime = file.type || (isPdf ? 'application/pdf' : 'image/jpeg');
      const gem = await analizarDocumentoConGemini(archivoSeleccionadoBase64, mime, file.name, numPages);
      if (gem) {
        usadoGemini = true;
        geminiMotivo = gem.motivo || '';
        if (gem.tipoActividad && CATALOGO_ACTIVIDADES[gem.tipoActividad]) {
          const catGem = CATALOGO_ACTIVIDADES[gem.tipoActividad];
          tipoEncontrado = { id: catGem.id, nombre: catGem.nombre, icono: catGem.icono, codigo: catGem.codigo };
        }
        if (gem.fecha) {
          fechaEncontrada = gem.fecha;
          origenOcr = 'Gemini IA';
        }
      }
    }

    // A. Respaldo local PDF.js + Tesseract solo si Gemini no devolvió tipo o fecha
    if ((!fechaEncontrada || !tipoEncontrado) && isPdf && arrayBuffer && window.pdfjsLib) {
      try {
        if (loadingTxt) loadingTxt.textContent = 'Analizando interior del PDF (texto digital)...';

        const pdf = pdfDocCached || await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
        numPages = pdf.numPages || numPages;
        const maxPags = Math.min(pdf.numPages, 3);
        let extractedText = '';

        for (let p = 1; p <= maxPags; p++) {
          const page = await pdf.getPage(p);
          const textContent = await page.getTextContent();
          const pText = textContent.items.map(it => it.str).join(' ');
          extractedText += pText + ' ';
        }

        fullExtractedText += ' ' + extractedText;

        if (extractedText.trim().length > 25) {
          if (!fechaEncontrada) {
            const f = buscarFechasEnTexto(extractedText);
            if (f) {
              fechaEncontrada = f;
              origenOcr = 'interior del PDF (texto digital)';
            }
          }
          if (!tipoEncontrado) {
            const t = detectarTipoActividadDeTexto(extractedText, file ? file.name : '', numPages);
            if (t) {
              tipoEncontrado = t;
            }
          }
        }

        // B. Si el PDF no tiene texto suficiente o falta fecha/tipo, ejecutar OCR sobre la Página 1
        if ((!fechaEncontrada || !tipoEncontrado || extractedText.trim().length < 25) && window.Tesseract) {
          if (loadingTxt) loadingTxt.textContent = 'Escaneo detectado: Ejecutando OCR en página 1...';

          const page1 = await pdf.getPage(1);
          const viewport = page1.getViewport({ scale: 2.0 });
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          canvas.width = viewport.width;
          canvas.height = viewport.height;

          await page1.render({ canvasContext: context, viewport: viewport }).promise;

          const ocrResult = await Tesseract.recognize(canvas, 'spa', {
            logger: m => {
              if (m.status === 'recognizing text' && loadingTxt) {
                loadingTxt.textContent = `OCR en progreso: ${Math.round((m.progress || 0) * 100)}%`;
              }
            }
          });

          if (ocrResult && ocrResult.data && ocrResult.data.text) {
            fullExtractedText += ' ' + ocrResult.data.text;
            if (!fechaEncontrada) {
              const fOcr = buscarFechasEnTexto(ocrResult.data.text);
              if (fOcr) {
                fechaEncontrada = fOcr;
                origenOcr = 'OCR en escaneo de PDF';
              }
            }
            if (!tipoEncontrado) {
              const tOcr = detectarTipoActividadDeTexto(ocrResult.data.text, file ? file.name : '', numPages);
              if (tOcr) tipoEncontrado = tOcr;
            }
          }
        }
      } catch (errPdf) {
        console.warn('Aviso en análisis de PDF:', errPdf);
      }
    }

    // C. Si es una imagen directa (JPG, PNG) y faltan datos, ejecutar OCR local con Tesseract.js
    if ((!fechaEncontrada || !tipoEncontrado) && isImage && window.Tesseract) {
      if (loadingTxt) loadingTxt.textContent = 'Ejecutando OCR sobre la imagen...';

      const ocrResult = await Tesseract.recognize(file, 'spa', {
        logger: m => {
          if (m.status === 'recognizing text' && loadingTxt) {
            loadingTxt.textContent = `OCR en progreso: ${Math.round((m.progress || 0) * 100)}%`;
          }
        }
      });

      if (ocrResult && ocrResult.data && ocrResult.data.text) {
        fullExtractedText += ' ' + ocrResult.data.text;
        if (!fechaEncontrada) {
          const fImg = buscarFechasEnTexto(ocrResult.data.text);
          if (fImg) {
            fechaEncontrada = fImg;
            origenOcr = 'OCR en imagen';
          }
        }
        if (!tipoEncontrado) {
          const tImg = detectarTipoActividadDeTexto(ocrResult.data.text, file ? file.name : '', 1);
          if (tImg) tipoEncontrado = tImg;
        }
      }
    }

    // D. Si aún no encontramos el tipo en el texto interior, evaluar nombre del archivo
    if (!tipoEncontrado && file && file.name) {
      tipoEncontrado = detectarTipoActividadDeTexto('', file.name, numPages);
    }
  } catch (errGlobal) {
    console.warn('Aviso en proceso OCR:', errGlobal);
  } finally {
    if (loadingBadge) {
      loadingBadge.classList.add('hidden');
      loadingBadge.style.display = 'none';
    }
  }

  // 1. Actualizar tipo de documento (Gemini IA tiene prioridad porque lee el contenido real del PDF)
  if (tipoEncontrado) {
    if (!usadoGemini && window._tipoFijadoPorNombre) {
      console.log('Tipo de actividad determinado por nombre de archivo prevalece sobre OCR local:', window._tipoFijadoPorNombre);
    } else {
      cambiarActividadEnModal(tipoEncontrado.id, true /* esPorOcr */);
      mostrarToast(usadoGemini
        ? `✨ Gemini IA: ${tipoEncontrado.nombre}${geminiMotivo ? ' (' + geminiMotivo + ')' : ''}`
        : `✨ Clasificación OCR precisa: ${tipoEncontrado.nombre}`);
    }
  }

  // 2. Actualizar fecha (Gemini IA tiene prioridad porque lee la fecha real del documento)
  if (fechaEncontrada && inputFecha) {
    if (!usadoGemini && window._fechaFijadaPorNombre) {
      console.log('Fecha técnica determinada por nombre de archivo prevalece sobre OCR local:', window._fechaFijadaPorNombre);
    } else {
      inputFecha.value = fechaEncontrada;
      actualizarPreviewNombreArchivo();

      if (badge && badgeTxt) {
        const partes = fechaEncontrada.split('-');
        const fechaFmt = `${partes[2]}/${partes[1]}/${partes[0]}`;
        badge.className = 'mt-1.5 p-1.5 px-2 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-800 flex items-center justify-between gap-1 transition';
        badge.style.display = 'flex';
        badgeTxt.innerHTML = `✨ Fecha detectada por <strong>OCR</strong> (${origenOcr}): <strong>${fechaFmt}</strong>. Puedes modificarla si lo deseas.`;
        badge.classList.remove('hidden');
      }
      mostrarToast(`✨ Fecha detectada por OCR: ${fechaEncontrada}`);
    }
  }
}

// ==================== ENVÍO Y GUARDADO A GOOGLE DRIVE / APPS SCRIPT ====================

async function guardarActividadYSubir() {
  const est = AppState.establecimientoSeleccionado;
  if (!est) return;

  const fecha = document.getElementById('act-fecha').value;
  if (!fecha) {
    alert('Por favor indica la fecha de realización de la actividad.');
    return;
  }

  const preventor = document.getElementById('act-preventor') ? document.getElementById('act-preventor').value.trim() : '';
  if (preventor) localStorage.setItem('hys_ultimo_preventor', preventor);

  const obsElem = document.getElementById('act-obs');
  const observaciones = obsElem ? obsElem.value.trim() : '';

  const detalle = obtenerDetalleActualParaCodificacion();
  let estado = 'Completado';
  let obsFinal = observaciones;
  if (currentActividadModal === 'constancia_visita') {
    const stCv = document.getElementById('campo-cv-estado');
    estado = stCv ? stCv.value : 'Firmada in situ';
    const firmante = document.getElementById('campo-cv-firmante') ? document.getElementById('campo-cv-firmante').value.trim() : '';
    if (firmante) {
      obsFinal = (obsFinal ? obsFinal + ' | ' : '') + 'Firmado por: ' + firmante;
    }
  } else if (currentActividadModal === 'informe_tecnico') {
    const stInf = document.getElementById('campo-informe-estado');
    estado = stInf ? stInf.value : 'Completado';
    const cantD = document.getElementById('campo-informe-cant-desvios') ? document.getElementById('campo-informe-cant-desvios').value.trim() : '';
    if (cantD) {
      obsFinal = (obsFinal ? obsFinal + ' | ' : '') + 'Desvíos detectados: ' + cantD;
    }
  } else if (currentActividadModal === 'muestra_agua') {
    estado = 'Muestra Tomada (En Análisis)';
  } else if (currentActividadModal === 'analisis_agua') {
    const resBac = document.getElementById('campo-agua-res-bac') ? document.getElementById('campo-agua-res-bac').value : 'APTO';
    const resFq = document.getElementById('campo-agua-res-fq') ? document.getElementById('campo-agua-res-fq').value : 'APTO';
    estado = (resBac === 'APTO' && resFq === 'APTO') ? 'Apto (Potable)' : 'No Apto';
  } else if (currentActividadModal === 'medicion_pat') {
    const dic = document.getElementById('campo-pat-dictamen') ? document.getElementById('campo-pat-dictamen').value : '';
    if (dic.includes('No Conforme')) estado = 'No Conforme';
    else if (dic.includes('Observaciones')) estado = 'Con Observaciones';
    else estado = 'Conforme';
  }

  const duplicadoExistente = buscarActividadDuplicada(est.id, currentActividadModal, fecha);
  let permitirReemplazo = false;

  if (duplicadoExistente) {
    const catNom = (CATALOGO_ACTIVIDADES[currentActividadModal] && CATALOGO_ACTIVIDADES[currentActividadModal].nombre) || currentActividadModal;
    const fFmt = formatearFechaDdmmaaa(fecha);
    const mensajeDup = `⚠️ ATENCIÓN - DOCUMENTO DUPLICADO DETECTADO:\n\nYa existe registrado un documento de "${catNom}" para la fecha ${fFmt} en esta sede.\n\nArchivo actual: ${duplicadoExistente.fileName || 'Documento existente'}\n\n¿Deseás REEMPLAZAR y actualizar el archivo existente?\n\n• Presioná 'Aceptar' para REEMPLAZAR.\n• Presioná 'Cancelar' para cancelar la subida y modificar la fecha o tipo.`;
    const confirmaReemplazo = confirm(mensajeDup);
    if (!confirmaReemplazo) {
      return;
    }
    permitirReemplazo = true;
  }

  const ext = archivoSeleccionadoMeta ? archivoSeleccionadoMeta.ext : 'pdf';
  const codedFileName = generarCodigoArchivo(est.organismo, est.nroEstab, currentActividadModal, fecha, detalle, ext);

  const progressBox = document.getElementById('upload-progress-box');
  const progressBar = document.getElementById('upload-progress-bar');
  const progressLabel = document.getElementById('upload-progress-label');
  const btnSubmit = document.getElementById('btn-guardar-actividad');

  if (progressBox) {
    progressBox.classList.remove('hidden');
    progressBox.style.display = 'block';
    progressBox.classList.add('upload-box-active');
  }
  if (progressBar) {
    progressBar.classList.add('progress-bar-animated-stripes');
  }
  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-2"></i> Subiendo a Drive...';
  }

  let progActual = 15;
  animarProgreso(progressBar, progressLabel, progActual, 'Preparando metadatos y codificación oficial...');

  const progressInterval = setInterval(() => {
    if (progActual < 85) {
      progActual += Math.floor(Math.random() * 8) + 4;
      if (progActual > 85) progActual = 85;
      let msg = 'Subiendo archivo binario a Google Drive...';
      if (progActual > 35 && progActual <= 65) {
        msg = 'Verificando y organizando carpetas en Google Drive...';
      } else if (progActual > 65) {
        msg = 'Asentando registro en Google Sheets...';
      }
      animarProgreso(progressBar, progressLabel, progActual, msg);
    }
  }, 550);

  let cleanB64 = (archivoSeleccionadoBase64 || '').trim();
  if (cleanB64.includes(',')) {
    cleanB64 = cleanB64.substring(cleanB64.indexOf(',') + 1);
  }
  cleanB64 = cleanB64.replace(/\s+/g, '');

  const payload = {
    tipoOperacion: 'upload_actividad_documento',
    tipoActividad: currentActividadModal,
    fechaActividad: fecha,
    estadoActividad: estado,
    detalle: detalle,
    preventor: preventor,
    observaciones: obsFinal,
    permitirReemplazo: permitirReemplazo,
    fileBase64: cleanB64,
    originalFileName: archivoSeleccionadoMeta ? archivoSeleccionadoMeta.originalName : '',
    mimeType: archivoSeleccionadoMeta ? archivoSeleccionadoMeta.type : 'application/pdf',
    establecimiento: {
      id: est.id,
      organismo: est.organismo,
      razonSocial: est.razonSocial || est.organismo,
      nombreEstablecimiento: est.nombreEstablecimiento,
      domicilio: est.domicilio,
      localidad: est.localidad,
      nroEstab: est.nroEstab,
      cuit: est.cuit
    }
  };

  let driveUrl = '';
  let driveFileId = '';
  let monthFolderUrl = '';
  let monthFolderId = '';
  let monthKey = '';
  let monthLabel = '';
  let registroId = 'ACT_' + Date.now();

  try {
    const webhookUrl = getWebhookUrl();
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    clearInterval(progressInterval);
    animarProgreso(progressBar, progressLabel, 92, 'Procesando confirmación del servidor...');
    const result = await response.json();

    if (result && result.status === 'success') {
      driveUrl = result.fileUrl || '';
      driveFileId = result.fileId || '';
      registroId = result.registroId || registroId;
      monthFolderUrl = result.monthFolderUrl || '';
      monthFolderId = result.monthFolderId || '';
      monthKey = result.monthKey || '';
      monthLabel = result.monthLabel || '';

      if (monthFolderUrl && monthKey) {
        AppState.carpetasMensuales[monthKey] = {
          key: monthKey,
          label: monthLabel || monthKey,
          url: monthFolderUrl,
          id: monthFolderId
        };
        if (result.parentMensualUrl) {
          AppState.parentMensualUrl = result.parentMensualUrl;
        }
        guardarCarpetasMensualesLocal();
      }
      if (result && result.estabFolderUrl) {
        AppState.carpetasEstablecimientos[est.id] = {
          url: result.estabFolderUrl,
          id: result.estabFolderId || '',
          folderName: obtenerNombreCarpetaEstablecimiento(est),
          orgFolderUrl: result.orgFolderUrl || '',
          orgFolderName: est.organismo
        };
        guardarCarpetasEstablecimientosLocal();
        actualizarEnlacesCarpetaLateral(est);
      }
    } else if (result && result.status === 'duplicate_warning') {
      clearInterval(progressInterval);
      if (progressBar) progressBar.classList.remove('progress-bar-animated-stripes');
      if (progressBox) progressBox.classList.remove('upload-box-active');
      alert(`⚠️ Aviso de Duplicado:\n\n${result.message}`);
      if (progressBox) {
        progressBox.classList.add('hidden');
        progressBox.style.display = 'none';
      }
      if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = '<i class="fa-solid fa-floppy-disk mr-2"></i>Guardar Actividad';
      }
      return;
    } else {
      console.warn('Respuesta no exitosa de Apps Script:', result);
      mostrarToast('⚠️ Aviso del servidor: ' + ((result && result.message) || 'Guardado local'));
    }
  } catch (err) {
    clearInterval(progressInterval);
    console.warn('No se pudo conectar inmediatamente con Google Apps Script (se guardará localmente):', err);
    mostrarToast('⚠️ Conexión no disponible. Se guardó copia local.');
  }

  clearInterval(progressInterval);
  animarProgreso(progressBar, progressLabel, 100, '¡Guardado completado exitosamente!');
  if (progressBar) progressBar.classList.remove('progress-bar-animated-stripes');
  if (progressBox) progressBox.classList.remove('upload-box-active');
  if (btnSubmit) {
    btnSubmit.innerHTML = '<i class="fa-solid fa-circle-check mr-2"></i> ¡Guardado!';
  }

  if (!AppState.actividadesRegistradas[est.id]) {
    AppState.actividadesRegistradas[est.id] = [];
  }

  const mInfo = parsearAnioMesCliente(fecha);
  const mFUrl = monthFolderUrl || (AppState.carpetasMensuales[mInfo.key] ? AppState.carpetasMensuales[mInfo.key].url : '');

  const nuevoRegistro = {
    id: registroId,
    tipoActividad: currentActividadModal,
    fechaActividad: fecha,
    estadoActividad: estado,
    detalle: detalle,
    preventor: preventor,
    observaciones: obsFinal,
    fileName: codedFileName,
    fileUrl: driveUrl,
    fileId: driveFileId,
    monthFolderUrl: mFUrl,
    monthKey: monthKey || mInfo.key,
    monthLabel: monthLabel || mInfo.label,
    timestamp: new Date().toISOString()
  };

  if (permitirReemplazo && duplicadoExistente) {
    const idx = AppState.actividadesRegistradas[est.id].findIndex(a => a.id === duplicadoExistente.id || (a.fileName && duplicadoExistente.fileName && a.fileName === duplicadoExistente.fileName));
    if (idx >= 0) {
      AppState.actividadesRegistradas[est.id][idx] = nuevoRegistro;
    } else {
      AppState.actividadesRegistradas[est.id].push(nuevoRegistro);
    }
  } else {
    AppState.actividadesRegistradas[est.id].push(nuevoRegistro);
  }
  guardarLegajoLocal();

  setTimeout(() => {
    cerrarModal('modal-registro-actividad');
    seleccionarEstablecimiento(est.id);
    renderRepositorioGlobal(true);
    renderMatrizAnual();
    renderDashboard();
    if (driveUrl) {
      mostrarToast(`✓ Subido a Google Drive y carpeta mensual: ${mInfo.label}`);
    } else {
      mostrarToast(`✓ Guardado localmente en sede ${est.nroEstab ? '#' + est.nroEstab : ''}`);
    }
  }, 600);
}
window.guardarActividadYSubir = guardarActividadYSubir;

function abrirModalSubirArchivoParaRegistro(registroId, estId, tipoActividad) {
  seleccionarEstablecimiento(estId);
  const actNorm = normalizarTipoActividad(tipoActividad);
  abrirModalRegistrarActividad(actNorm);

  const acts = AppState.actividadesRegistradas[estId] || [];
  const reg = acts.find(a => a.id === registroId || a.fileName === registroId);
  if (reg && reg.fechaActividad) {
    const inputFecha = document.getElementById('act-fecha');
    if (inputFecha) {
      inputFecha.value = reg.fechaActividad;
      actualizarPreviewNombreArchivo();
    }
  }
  mostrarToast('📂 Selecciona el archivo para subirlo a Google Drive.');
}
window.abrirModalSubirArchivoParaRegistro = abrirModalSubirArchivoParaRegistro;

function renderDashboard() {
  if (AppState.moduloActivo === 'matriz') {
    renderMatrizAnual();
  }
}
window.renderDashboard = renderDashboard;

function actualizarIndicadorLegajo(targetEstId) {
  const est = AppState.establecimientos[targetEstId];
  if (est && AppState.moduloActivo === 'ficha') {
    renderFichaEstablecimiento(est);
  }
}
window.actualizarIndicadorLegajo = actualizarIndicadorLegajo;

function actualizarProgresoGeneral() {
  // No-op de seguridad
}
window.actualizarProgresoGeneral = actualizarProgresoGeneral;

function animarProgreso(bar, label, targetPercent, text) {
  if (bar) bar.style.width = targetPercent + '%';
  if (label) {
    const icon = targetPercent >= 100 ? '<i class="fa-solid fa-circle-check" style="color:#16A34A;margin-right:6px;"></i>' : '<i class="fa-solid fa-spinner fa-spin" style="margin-right:6px;"></i>';
    label.innerHTML = `${icon} ${text}`;
  }
  const pctEl = document.getElementById('upload-progress-pct');
  if (pctEl) pctEl.textContent = `${targetPercent}%`;
  const sublabel = document.getElementById('upload-progress-sublabel');
  if (sublabel && targetPercent >= 100) {
    sublabel.textContent = 'Documento registrado y archivado exitosamente en Google Drive.';
  }
}

// ==================== SUBIDA RÁPIDA GENERAL POR ESTABLECIMIENTO ====================

/**
 * Clasificador inteligente y robusto de documentos y OCR para HyS.
 * Resuelve con alta precisión la distinción entre:
 * 1) INFORME FOTOGRÁFICO vs MEDICIÓN DE ILUMINACIÓN (evita que fotos o desvíos con palabras "iluminación/luces" se confundan con Res. 84/12)
 * 2) CONSTANCIA DE VISITA (CV oficial SRT) vs INFORME TÉCNICO / FOTOGRÁFICO (evita que un informe con fecha de visita se tome como CV o que un CV con "motivo de visita: informe" se degrade a informe).
 */
function detectarTipoActividadDeTexto(texto, nombreArchivo = '', numPages = 0) {
  const t = String(texto || '').toLowerCase();
  const fn = String(nombreArchivo || '').toLowerCase();
  if (!t && !fn) return null;

  // Extraer el encabezado del documento (primeros 1500 caracteres, donde reside el título formal)
  const headerText = t.substring(0, 1500);

  const scores = {
    medicion_iluminacion: 0,
    medicion_ruido: 0,
    medicion_pat: 0,
    analisis_agua: 0,
    muestra_agua: 0,
    confeccion_rar: 0,
    confeccion_rgrl: 0,
    res_886: 0,
    capacitaciones: 0,
    carga_fuego: 0,
    simulacro: 0,
    constancia_visita: 0,
    informe_tecnico: 0
  };

  // ================= 1. EVALUACIÓN POR PATRONES EN NOMBRE DE ARCHIVO =================
  if (fn) {
    const fnClean = fn.replace(/[-_.\s]+/g, '_');

    // Informe Fotográfico / Relevamiento / Anexo de Fotos (prioridad absoluta para evitar confusión con CV)
    const esFotoEnNombre = (
      fn.includes('foto') || fn.includes('fotograf') ||
      fn.includes('relevamiento') || fn.includes('inf_foto') ||
      fn.includes('informe_foto') || fn.includes('reporte_foto') ||
      fn.includes('anexo_foto') || fn.includes('inf_tecnico') ||
      fn.includes('informe_tec')
    );
    if (esFotoEnNombre) {
      scores.informe_tecnico += 350;
      scores.constancia_visita -= 500; // Impide categóricamente que fotos se confundan con CV
    }

    // Constancia de Visita Oficial
    const esCvEnNombre = (
      /(?:^|_)(?:cv|constancia_visita|constancia_de_visita|acta_visita|acta_de_visita|hoja_visita)(?:_|$)/i.test(fnClean) ||
      /\bcv\b/i.test(fn) || fn.includes('_cv_') || fn.includes('-cv-') || fn.includes('_cv.')
    );
    if (esCvEnNombre && !esFotoEnNombre) {
      scores.constancia_visita += 350;
      scores.informe_tecnico -= 500;
    }

    // Medición de Iluminación
    if (fn.includes('_ilum_') || fn.includes('_iluminacion_') || fn.includes('iluminacion.pdf') || fn.includes('ilum.pdf') || fn.includes('res_84_12') || fn.includes('84_12') || fn.includes('res84')) {
      scores.medicion_iluminacion += 150;
    }
    // Ruido
    if (fn.includes('_ruido_') || fn.includes('_sonoro_') || fn.includes('ruido.pdf') || fn.includes('res_85_12') || fn.includes('res85')) {
      scores.medicion_ruido += 150;
    }
    // Puesta a Tierra
    if (fn.includes('_pat_') || fn.includes('_puesta_a_tierra_') || fn.includes('pat.pdf') || fn.includes('res_900_15') || fn.includes('res900')) {
      scores.medicion_pat += 150;
    }
    // Análisis de Agua
    if (fn.includes('_agua_protocolo_') || fn.includes('agua_protocolo') || fn.includes('_lab_') || fn.includes('liaquim') || fn.includes('analisis_agua')) {
      scores.analisis_agua += 150;
    }
    // Toma de muestra de Agua
    if (fn.includes('_agua_toma_') || fn.includes('_toma_agua_') || fn.includes('toma_de_muestra') || fn.includes('cadena_custodia')) {
      scores.muestra_agua += 150;
    }
    // RAR
    if (/\b(?:confeccion_)?rar\b/i.test(fn) || fn.includes('_rar_') || fn.includes('rar.pdf')) {
      scores.confeccion_rar += 150;
    }
    // RGRL
    if (/\b(?:confeccion_)?rgrl\b/i.test(fn) || fn.includes('_rgrl_') || fn.includes('rgrl.pdf')) {
      scores.confeccion_rgrl += 150;
    }
    // Carga de Fuego
    if (fn.includes('_carga_fuego_') || fn.includes('carga_de_fuego') || fn.includes('carga_fuego')) {
      scores.carga_fuego += 150;
    }
    // Capacitaciones
    if (fn.includes('_capacitacion_') || fn.includes('capacitaciones') || fn.includes('capacitacion')) {
      scores.capacitaciones += 150;
    }
    // Simulacro
    if (fn.includes('_simulacro_') || fn.includes('simulacro')) {
      scores.simulacro += 150;
    }
    // Ergonomía
    if (fn.includes('_res_886_') || fn.includes('_ergo_') || fn.includes('ergonomia') || fn.includes('886_15')) {
      scores.res_886 += 150;
    }
  }

  // ================= 2. EVALUACIÓN POR ENCABEZADO / TÍTULO PRINCIPAL (PAGE 1) =================
  if (headerText) {
    // Marcadores fotográficos en encabezado o texto general
    const tieneMarcadoresFoto = (
      t.includes('informe fotográfico') || t.includes('informe fotografico') ||
      t.includes('relevamiento fotográfico') || t.includes('relevamiento fotografico') ||
      t.includes('registro fotográfico') || t.includes('registro fotografico') ||
      t.includes('anexo fotográfico') || t.includes('anexo fotografico') ||
      t.includes('reporte fotográfico') || t.includes('reporte fotografico') ||
      t.includes('evidencia fotográfica') || t.includes('evidencia fotografica') ||
      t.includes('registro de imágenes') || t.includes('registro de imagenes') ||
      /\bfoto\s*[1-9]\b/.test(t) || /\bfotograf[ií]a\s*[1-9]\b/.test(t) || /\bimagen\s*[1-9]\b/.test(t)
    );

    if (tieneMarcadoresFoto) {
      scores.informe_tecnico += 250;
      scores.constancia_visita -= 400; // Impide categóricamente que informes con fotos se cataloguen como CV
    }

    // A. Constancia de Visita Oficial (requiere encabezado formal explícito y ausencia de galería fotográfica)
    const tieneHeaderCV = (
      headerText.includes('constancia de visita') ||
      headerText.includes('constancia de visitas') ||
      headerText.includes('acta de visita') ||
      headerText.includes('formulario de visita') ||
      headerText.includes('hoja de visita')
    );
    if (tieneHeaderCV && !tieneMarcadoresFoto) {
      scores.constancia_visita += 200;
      scores.informe_tecnico -= 200;
    }

    // B. Informe Fotográfico / Técnico formal
    if (headerText.includes('informe fotográfico') || headerText.includes('informe fotografico') || headerText.includes('relevamiento fotográfico') || headerText.includes('relevamiento inicial') || headerText.includes('informe de visita técnica') || headerText.includes('informe de relevamiento')) {
      scores.informe_tecnico += 200;
    }

    // C. Protocolos Técnicos Específicos
    if (headerText.includes('protocolo para la medición del nivel de iluminación') || headerText.includes('protocolo de medición de iluminación') || headerText.includes('protocolo de medicion de iluminacion') || headerText.includes('protocolo de iluminaci')) {
      scores.medicion_iluminacion += 160;
    }
    if (headerText.includes('protocolo para la medición del nivel sonoro') || headerText.includes('protocolo de medición de ruido') || headerText.includes('protocolo de medicion de ruido') || headerText.includes('protocolo de ruido')) {
      scores.medicion_ruido += 160;
    }
    if (headerText.includes('protocolo para la medición de la puesta a tierra') || headerText.includes('protocolo de puesta a tierra') || headerText.includes('protocolo de continuidad de las masas')) {
      scores.medicion_pat += 160;
    }
    if (headerText.includes('protocolo de análisis de agua') || headerText.includes('informe de ensayo de agua') || headerText.includes('certificado de análisis bromatológico') || headerText.includes('análisis fisicoquímico y bacteriológico')) {
      scores.analisis_agua += 150;
    }
  }

  // ================= 3. ANÁLISIS DE ESTRUCTURA Y VOCABULARIO TÉCNICO INTERNO =================
  if (t) {
    // --- ILUMINACIÓN (Res. 84/12) ---
    const tieneNormaIlum = (t.includes('84/12') || t.includes('84/2012')) && (t.includes('resolución') || t.includes('resolucion') || t.includes('res.') || t.includes('srt') || t.includes('protocolo'));
    const tieneLuxometro = t.includes('luxómetro') || t.includes('luxometro') || t.includes('luxometría') || t.includes('luxometria');
    const tieneTablaLux = (t.includes('lux') || t.includes('iluminancia') || t.includes('e media') || t.includes('em (lux)')) && (t.includes('valor medido') || t.includes('nivel exigido') || t.includes('puntos de medición') || t.includes('punto de medicion'));

    if (tieneNormaIlum) scores.medicion_iluminacion += 90;
    if (tieneLuxometro) scores.medicion_iluminacion += 80;
    if (tieneTablaLux) scores.medicion_iluminacion += 70;

    // DESAMBIGUACIÓN FUNDAMENTAL:
    // Si el texto menciona "iluminación" pero se refiere a lámparas, artefactos, luminarias, iluminación de emergencia o falta de iluminación edilicia:
    const esObservacionEdiliciaIlum = t.includes('iluminación de emergencia') || t.includes('iluminacion de emergencia') || t.includes('luces de emergencia') || t.includes('luminaria') || t.includes('luminarias') || t.includes('tubos fluorescentes') || t.includes('artefactos de iluminación') || t.includes('artefactos de iluminacion') || t.includes('falta de iluminación') || t.includes('falta de iluminacion') || t.includes('iluminación deficiente') || t.includes('iluminacion deficiente');
    if (esObservacionEdiliciaIlum) {
      scores.informe_tecnico += 50; // Es típicamente un desvío fotografiado en un informe
      // Si NO tiene protocolo formal, ni luxómetro, ni tabla de lux, PENALIZAR fuertemente para que no usurpe medicion_iluminacion
      if (!tieneLuxometro && !tieneTablaLux && !headerText.includes('protocolo')) {
        scores.medicion_iluminacion -= 100;
      }
    }

    // --- CONSTANCIA DE VISITA (CV) ---
    const tieneFirmaCV = t.includes('firma del empleador') || t.includes('firma del responsable') || t.includes('firma del profesional') || t.includes('firma del preventor') || t.includes('firma y aclaración') || t.includes('firma y aclaracion') || t.includes('aclaración de firma');
    const tieneNotifCV = t.includes('se deja constancia') || t.includes('notificado del servicio') || t.includes('en el día de la fecha') || t.includes('motivo de la visita') || t.includes('carácter de la visita') || t.includes('caracter de la visita');
    const tieneSrtHeader = t.includes('superintendencia de riesgos del trabajo') || (t.includes('srt') && (t.includes('visita') || t.includes('constancia')));

    if (tieneFirmaCV) scores.constancia_visita += 60;
    if (tieneNotifCV) scores.constancia_visita += 60;
    if (tieneSrtHeader) scores.constancia_visita += 40;

    // --- INFORME FOTOGRÁFICO / TÉCNICO ---
    const tieneMarcadoresFoto = t.includes('foto 1') || t.includes('foto 2') || t.includes('foto 3') || t.includes('fotografía 1') || t.includes('fotografia 1') || t.includes('imagen 1') || t.includes('figura 1') || t.includes('registro fotográfico') || t.includes('registro fotografico') || t.includes('evidencia fotográfica');
    const tieneDesvios = t.includes('desvíos detectados') || t.includes('desvios detectados') || t.includes('condición insegura') || t.includes('condiciones inseguras') || t.includes('medidas correctivas recomendadas') || t.includes('recomendaciones de seguridad') || t.includes('observaciones técnicas') || t.includes('matriz de desvíos');
    
    if (tieneMarcadoresFoto) scores.informe_tecnico += 70;
    if (tieneDesvios) scores.informe_tecnico += 50;
    if (t.includes('informe técnico') || t.includes('informe tecnico')) scores.informe_tecnico += 50;

    // --- RUIDO (Res. 85/12) ---
    if ((t.includes('85/12') || t.includes('85/2012')) && (t.includes('resolución') || t.includes('res.') || t.includes('srt') || t.includes('protocolo'))) scores.medicion_ruido += 90;
    if (t.includes('sonómetro') || t.includes('sonometro') || t.includes('dosímetro') || t.includes('dosimetro')) scores.medicion_ruido += 80;
    if (t.includes('db(a)') || t.includes('nivel sonoro continuo equivalente') || t.includes('laeq') || t.includes('dosis de ruido')) scores.medicion_ruido += 60;

    // --- PUESTA A TIERRA (Res. 900/15) ---
    if ((t.includes('900/15') || t.includes('900/2015')) && (t.includes('resolución') || t.includes('res.') || t.includes('srt') || t.includes('protocolo'))) scores.medicion_pat += 90;
    if (t.includes('telurímetro') || t.includes('telurimetro') || t.includes('resistencia de puesta a tierra') || t.includes('continuidad de las masas')) scores.medicion_pat += 80;
    if (t.includes('jabalina') || t.includes('electrodo de dispersión') || /\bpat\b/i.test(t)) scores.medicion_pat += 40;

    // --- ANÁLISIS DE AGUA vs TOMA DE MUESTRA ---
    if (t.includes('bacteriol') || t.includes('aerobios mesófilos') || t.includes('aerobios mesofilos') || t.includes('escherichia coli') || t.includes('pseudomonas') || t.includes('turbiedad') || t.includes('cloro residual') || t.includes('código alimentario argentino')) scores.analisis_agua += 100;
    if (t.includes('toma de muestra') || t.includes('cadena de custodia') || t.includes('remisión de muestra') || t.includes('remito de muestra')) scores.muestra_agua += 100;

    // --- RAR ---
    if (t.includes('relevamiento de agentes de riesgo') || t.includes('nómina de trabajadores expuestos') || t.includes('nomina de trabajadores expuestos') || t.includes('personal expuesto') || t.includes('código esop') || t.includes('codigos esop') || t.includes('formulario rar')) scores.confeccion_rar += 120;

    // --- RGRL ---
    if (t.includes('relevamiento general de riesgos laborales') || t.includes('relevamiento general de riesgos') || (t.includes('decreto 351') && t.includes('anexo i')) || (t.includes('463/09') && t.includes('anexo i')) || t.includes('formulario rgrl')) scores.confeccion_rgrl += 120;

    // --- ERGONOMÍA (Res. 886/15) ---
    if (t.includes('886/15') || t.includes('ergonom') || t.includes('levantamiento manual de cargas') || t.includes('trastornos musculoesqueléticos') || t.includes('nam')) scores.res_886 += 110;

    // --- CARGA DE FUEGO ---
    if (t.includes('carga de fuego') || t.includes('potencial extintor') || t.includes('poder calorífico') || t.includes('poder calorifico') || t.includes('carga térmica') || t.includes('carga termica')) scores.carga_fuego += 120;

    // --- CAPACITACIONES ---
    if (t.includes('registro de capacitación') || t.includes('registro de capacitacion') || t.includes('asistencia a capacitación') || t.includes('temario de capacitación') || t.includes('personal capacitado')) scores.capacitaciones += 120;

    // --- SIMULACRO ---
    if (t.includes('simulacro de evacuación') || t.includes('simulacro de evacuacion') || t.includes('rol de evacuación') || t.includes('tiempo de evacuación')) scores.simulacro += 120;

    // ================= 4. REGLAS DE PENALIZACIÓN CRUZADA (DESAMBIGUACIÓN FINAL) =================
    // Si el encabezado o nombre dice claramente "Informe Fotográfico" / "Relevamiento":
    if (headerText.includes('informe fotográfico') || headerText.includes('informe fotografico') || headerText.includes('relevamiento fotográfico') || headerText.includes('relevamiento inicial') || fn.includes('_informe_') || fn.includes('informe_fotografico')) {
      scores.constancia_visita -= 120;
      if (!tieneLuxometro && !tieneTablaLux) scores.medicion_iluminacion -= 140;
    }

    // Si el encabezado o nombre dice claramente "Constancia de Visita":
    if (headerText.includes('constancia de visita') || headerText.includes('constancia de visitas') || headerText.includes('acta de visita') || fn.includes('_cv_') || fn.includes('cv_')) {
      scores.informe_tecnico -= 100;
      if (!tieneLuxometro && !tieneTablaLux) scores.medicion_iluminacion -= 120;
    }

    // Si es un protocolo formal de iluminación:
    if (headerText.includes('protocolo') && (headerText.includes('iluminaci') || tieneNormaIlum) && (tieneLuxometro || tieneTablaLux)) {
      scores.informe_tecnico -= 140;
      scores.constancia_visita -= 140;
    }

    // ================= 5. HEURÍSTICA POR CANTIDAD DE PÁGINAS (CV 1 HOJA vs INFORME MULTI-PÁGINA) =================
    if (numPages === 1) {
      // Una sola hoja sin galería fotográfica ni protocolo técnico específico suele ser Constancia de Visita (CV)
      const tieneProtocoloEspecifico = (
        scores.medicion_iluminacion >= 80 || scores.medicion_ruido >= 80 ||
        scores.medicion_pat >= 80 || scores.analisis_agua >= 80 ||
        scores.muestra_agua >= 80 || scores.confeccion_rar >= 80 ||
        scores.confeccion_rgrl >= 80 || scores.carga_fuego >= 80 ||
        scores.capacitaciones >= 80 || scores.simulacro >= 80 || scores.res_886 >= 80
      );
      if (!tieneMarcadoresFoto && !tieneProtocoloEspecifico) {
        scores.constancia_visita += 80;
      }
    } else if (numPages >= 3 || (numPages === 2 && t.length > 2200)) {
      // Documentos extensos con varias páginas y desarrollo de gestión son Informes, no CV
      const esNombreCvExplicito = fn.includes('_cv_') || fn.includes('constancia_visita');
      if (!esNombreCvExplicito) {
        scores.informe_tecnico += 110;
        scores.constancia_visita -= 150;
      }
    }
  }

  // Encontrar la categoría con mayor puntuación
  let maxScore = 0;
  let ganadorId = null;

  for (const [catId, score] of Object.entries(scores)) {
    if (score > maxScore) {
      maxScore = score;
      ganadorId = catId;
    }
  }

  // Umbral mínimo de confianza (35 puntos)
  if (!ganadorId || maxScore < 35) {
    if (fn) {
      if (fn.includes('_cv') || fn.includes('cv_')) ganadorId = 'constancia_visita';
      else if (fn.includes('_ilum')) ganadorId = 'medicion_iluminacion';
      else if (fn.includes('_informe') || fn.includes('_foto')) ganadorId = 'informe_tecnico';
      else if (fn.includes('_ruido')) ganadorId = 'medicion_ruido';
      else if (fn.includes('_pat')) ganadorId = 'medicion_pat';
      else if (fn.includes('_rar')) ganadorId = 'confeccion_rar';
      else if (fn.includes('_rgrl')) ganadorId = 'confeccion_rgrl';
      else if (fn.includes('_carga_fuego')) ganadorId = 'carga_fuego';
      else if (fn.includes('_capacitacion')) ganadorId = 'capacitaciones';
    }
  }

  if (!ganadorId) return null;

  const catalog = {
    constancia_visita: { id: 'constancia_visita', nombre: 'Constancia de Visita (CV)', icono: '📝', codigo: 'CV' },
    informe_tecnico: { id: 'informe_tecnico', nombre: 'Informe Fotográfico', icono: '📷', codigo: 'INFORME' },
    medicion_iluminacion: { id: 'medicion_iluminacion', nombre: 'Medición de Iluminación (Res. 84/12)', icono: '💡', codigo: 'ILUM' },
    medicion_ruido: { id: 'medicion_ruido', nombre: 'Medición de Ruido (Res. 85/12)', icono: '🔊', codigo: 'RUIDO' },
    medicion_pat: { id: 'medicion_pat', nombre: 'Puesta a Tierra (PAT - Res. 900/15)', icono: '⚡', codigo: 'PAT' },
    analisis_agua: { id: 'analisis_agua', nombre: 'Análisis de Agua (Protocolo Lab)', icono: '🔬', codigo: 'AGUA_PROTOCOLO' },
    muestra_agua: { id: 'muestra_agua', nombre: 'Muestra de Agua (Toma in situ)', icono: '💧', codigo: 'AGUA_TOMA' },
    confeccion_rar: { id: 'confeccion_rar', nombre: 'Confección de RAR (Agentes de Riesgo)', icono: '👥', codigo: 'RAR' },
    confeccion_rgrl: { id: 'confeccion_rgrl', nombre: 'Confección de RGRL (Dec. 351/79)', icono: '📋', codigo: 'RGRL' },
    res_886: { id: 'res_886', nombre: 'Ergonomía Res. 886/15 SRT', icono: '🪑', codigo: 'RES886' },
    capacitaciones: { id: 'capacitaciones', nombre: 'Capacitaciones HyS', icono: '🎓', codigo: 'CAPACITACION' },
    carga_fuego: { id: 'carga_fuego', nombre: 'Evaluación de Carga de Fuego', icono: '🔥', codigo: 'CARGA_FUEGO' },
    simulacro: { id: 'simulacro', nombre: 'Simulacro de Evacuación', icono: '🚨', codigo: 'SIMULACRO' }
  };

  return catalog[ganadorId] || null;
}
window.detectarTipoActividadDeTexto = detectarTipoActividadDeTexto;

function determinarTipoDocumentoTexto(texto, nombreArchivo = '') {
  const detectado = detectarTipoActividadDeTexto(texto, nombreArchivo);
  return detectado ? detectado.id : 'informe_tecnico';
}
window.determinarTipoDocumentoTexto = determinarTipoDocumentoTexto;

// ==================== SUBIDA RÁPIDA POR LOTE CON OCR ====================

let fastBatchItems = [];
let fastEstIdActual = null;
let fastIsUploading = false;
let fastPreviewUid = '';
let fastRenderedPreviewUid = '';

function renderPaneDocumento(container, blobUrl, titulo, isImage) {
  if (!container) return;
  if (!blobUrl) {
    container.innerHTML = `<div class="pdf-pane-head"><span>Previsualización de documento</span></div><div class="pdf-empty">Seleccioná o arrastrá un PDF o imagen para previsualizarlo acá al lado de los datos detectados.</div>`;
    return;
  }
  const icono = isImage ? '🖼️' : '📄';
  if (isImage) {
    container.innerHTML = `<div class="pdf-pane-head"><span title="${escapeHtml(titulo || 'Imagen')}">${icono} ${escapeHtml(titulo || 'Imagen')}</span><a href="${escapeHtml(blobUrl)}" target="_blank" rel="noopener">Abrir aparte ↗</a></div><div class="pdf-img-wrap"><img src="${escapeHtml(blobUrl)}" alt="${escapeHtml(titulo || 'Vista previa')}"></div>`;
  } else {
    const iframeSrc = `${blobUrl}#view=FitH`;
    container.innerHTML = `<div class="pdf-pane-head"><span title="${escapeHtml(titulo || 'Documento PDF')}">${icono} ${escapeHtml(titulo || 'Documento PDF')}</span><a href="${escapeHtml(blobUrl)}" target="_blank" rel="noopener">Abrir aparte ↗</a></div><iframe class="pdf-frame" src="${escapeHtml(iframeSrc)}"></iframe>`;
  }
}
window.renderPaneDocumento = renderPaneDocumento;

function mostrarPreviewIndividualLegajo(blobUrl, titulo, isImage) {
  const pane = document.getElementById('modal-act-pdf-preview');
  const wrap = document.getElementById('modal-act-split-wrap');
  const win = document.getElementById('modal-registro-actividad-window');
  if (!pane) return;
  if (blobUrl) {
    pane.style.display = 'flex';
    if (wrap) wrap.classList.add('split-preview');
    if (win) win.style.width = 'min(1260px, 96vw)';
    renderPaneDocumento(pane, blobUrl, titulo, isImage);
  } else {
    pane.style.display = 'none';
    pane.innerHTML = '';
    if (wrap) wrap.classList.remove('split-preview');
    if (win) win.style.width = '680px';
  }
}
window.mostrarPreviewIndividualLegajo = mostrarPreviewIndividualLegajo;

function limpiarPreviewIndividualLegajo() {
  window._archivoIndividualFile = null;
  window._archivoIndividualPreviewUrl = null;
  if (window._archivoIndividualBlobUrl) {
    try { URL.revokeObjectURL(window._archivoIndividualBlobUrl); } catch (e) {}
    window._archivoIndividualBlobUrl = null;
  }
  mostrarPreviewIndividualLegajo('', '', false);
}
window.limpiarPreviewIndividualLegajo = limpiarPreviewIndividualLegajo;

function renderPreviewMasivaLegajo(force) {
  const pane = document.getElementById('fast-pdf-preview');
  if (!pane) return;
  const it = fastBatchItems.find(x => x.id === fastPreviewUid && x.blobUrl);
  const key = it ? it.id : '';
  if (!force && key === fastRenderedPreviewUid) return;
  fastRenderedPreviewUid = key;
  if (it) {
    const esImg = Boolean((it.type && it.type.startsWith('image/')) || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes((it.ext || '').toLowerCase()));
    renderPaneDocumento(pane, it.blobUrl, it.originalName, esImg);
  } else {
    renderPaneDocumento(pane, '', '', false);
  }
}
window.renderPreviewMasivaLegajo = renderPreviewMasivaLegajo;

function verDocLote(itemId) {
  fastPreviewUid = itemId;
  renderPreviewMasivaLegajo(true);
  document.querySelectorAll('#fast-batch-list .bitem-card').forEach(el => {
    el.classList.toggle('active', el.dataset.uid === itemId);
  });
}
window.verDocLote = verDocLote;

function renderFiltrosOrganismosFast() {
  // Sin selector global de establecimiento en subida masiva: cada documento resuelve su propio organismo y sede.
}
window.renderFiltrosOrganismosFast = renderFiltrosOrganismosFast;

function abrirModalSubidaRapida() {
  const modal = document.getElementById('modal-subida-rapida-general');
  if (!modal) return;

  fastEstIdActual = null;

  // Resetear input de archivo
  const fileInput = document.getElementById('fast-file-input');
  if (fileInput) fileInput.value = '';

  const progBox = document.getElementById('fast-upload-progress-box');
  if (progBox) {
    progBox.classList.add('hidden');
    progBox.style.display = 'none';
  }

  // Actualizar badge del motor
  const badge = document.getElementById('fast-motor-badge');
  if (badge) {
    if (_geminiLegajoDisponible === true) {
      badge.innerHTML = '✨ <strong>Motor activo: Gemini IA</strong> + lectura de PDF local (cada archivo detecta su propio Organismo y Establecimiento).';
    } else if (_geminiLegajoDisponible === false) {
      badge.innerHTML = '<i class="fa-solid fa-file-lines" style="margin-right:5px;"></i><strong>Motor activo: PDF.js + OCR local</strong> (cada archivo detecta su propio Organismo y Establecimiento).';
    } else {
      badge.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles" style="margin-right:5px;"></i><strong>Motor de detección:</strong> Gemini IA + lectura de PDF local (cada archivo detecta su propio Organismo y Establecimiento).';
    }
  }

  // Configurar zona drag & drop
  configurarDragAndDropFast();

  // Renderizar la lista de documentos en lote y panel de previsualización
  renderFastBatchList();
  renderPreviewMasivaLegajo(true);

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.abrirModalSubidaRapida = abrirModalSubidaRapida;

function configurarDragAndDropFast() {
  const dropzone = document.getElementById('fast-dropzone');
  if (!dropzone || dropzone.dataset.dndInit) return;
  dropzone.dataset.dndInit = 'true';

  ['dragenter', 'dragover'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('border-blue-500', 'bg-blue-100/60');
    }, false);
  });

  ['dragleave', 'drop'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('border-blue-500', 'bg-blue-100/60');
    }, false);
  });

  dropzone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const files = dt ? dt.files : null;
    if (files && files.length > 0) {
      manejarArchivosSubidaRapida(files);
    }
  }, false);
}

function filtrarSelectEstablecimientosFast() {
  const inputNro = document.getElementById('fast-filtro-nro');
  const selOrg = document.getElementById('fast-filtro-organismo');
  const sel = document.getElementById('fast-select-estab');
  const countBadge = document.getElementById('fast-estab-count-badge');

  const valNro = (inputNro?.value || '').trim();
  const valOrg = (selOrg?.value || '').trim();

  const allEsts = Object.values(AppState.establecimientos);

  const filtrados = allEsts.filter(e => {
    // 1. Filtro Exclusivo por Nro de Establecimiento
    if (valNro) {
      if (!e.nroEstab) return false;
      const numInput = parseInt(valNro, 10);
      const numEstab = parseInt(e.nroEstab, 10);
      if (!isNaN(numInput) && !isNaN(numEstab)) {
        if (numInput !== numEstab) return false;
      } else {
        if (String(e.nroEstab).trim().toLowerCase() !== valNro.toLowerCase()) return false;
      }
    }

    // 2. Filtro estricto por Organismo (solo organismos)
    if (valOrg) {
      if (e.organismo !== valOrg && !sonOrganismosCoincidentes(e.organismo, valOrg)) return false;
    }

    return true;
  });

  if (countBadge) {
    countBadge.textContent = `${filtrados.length} sedes`;
  }

  if (!sel) return;
  sel.innerHTML = '';

  if (filtrados.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No se encontraron sedes coincidentes';
    sel.appendChild(opt);
    actualizarSedeHeaderFast(null);
    return;
  }

  // Si se ingresó un N° específico y hay exactamente 1 coincidencia, auto-seleccionarlo directamente
  if (valNro && filtrados.length === 1) {
    fastEstIdActual = filtrados[0].id;
  } else {
    // Si el actual sigue en la lista filtrada, mantenerlo; sino tomar el primero
    const existeActual = filtrados.some(e => e.id === fastEstIdActual);
    if (!existeActual && filtrados.length > 0) {
      fastEstIdActual = filtrados[0].id;
    }
  }

  filtrados.forEach(e => {
    const opt = document.createElement('option');
    opt.value = e.id;
    opt.textContent = `${e.nroEstab ? '#' + String(e.nroEstab).padStart(3, '0') + ' - ' : ''}${e.nombreEstablecimiento} (${e.organismo} | ${e.localidad || 'Entre Ríos'})`;
    if (e.id === fastEstIdActual) {
      opt.selected = true;
    }
    sel.appendChild(opt);
  });

  sel.value = fastEstIdActual;
  actualizarSedeHeaderFast();

  // Actualizar previews de nombres codificados en todos los items del lote
  if (fastBatchItems && fastBatchItems.length > 0) {
    fastBatchItems.forEach(it => actualizarPreviewItemLote(it));
  }
}
window.filtrarSelectEstablecimientosFast = filtrarSelectEstablecimientosFast;

function limpiarFiltrosSedeFast() {
  const inputNro = document.getElementById('fast-filtro-nro');
  const selOrg = document.getElementById('fast-filtro-organismo');
  if (inputNro) inputNro.value = '';
  if (selOrg) selOrg.value = '';
  filtrarSelectEstablecimientosFast();
}
window.limpiarFiltrosSedeFast = limpiarFiltrosSedeFast;

function manejarEnterFiltroNroFast(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    filtrarSelectEstablecimientosFast();
  }
}
window.manejarEnterFiltroNroFast = manejarEnterFiltroNroFast;

function poblarSelectEstablecimientosFast(selectedId, query = '') {
  filtrarSelectEstablecimientosFast();
}

function cambiarSedeEnSubidaRapida(newEstId) {
  if (!AppState.establecimientos[newEstId]) return;
  fastEstIdActual = newEstId;
  actualizarSedeHeaderFast();
  if (fastBatchItems && fastBatchItems.length > 0) {
    fastBatchItems.forEach(it => actualizarPreviewItemLote(it));
  }
}
window.cambiarSedeEnSubidaRapida = cambiarSedeEnSubidaRapida;

function actualizarSedeHeaderFast(forzadoEst = undefined) {
  const est = (forzadoEst !== undefined) ? forzadoEst : AppState.establecimientos[fastEstIdActual];
  const infoNom = document.getElementById('fast-info-nombre');
  const infoCuit = document.getElementById('fast-info-cuit');
  const infoLoc = document.getElementById('fast-info-loc');
  const alertaMismo = document.getElementById('fast-mismo-estab-alerta');

  if (!est) {
    if (infoNom) infoNom.textContent = 'Ningún establecimiento seleccionado';
    if (infoCuit) infoCuit.textContent = 'CUIT: -';
    if (infoLoc) infoLoc.textContent = 'Localidad: -';
    if (alertaMismo) alertaMismo.style.display = 'none';
    return;
  }

  if (infoNom) {
    infoNom.textContent = `${est.nroEstab ? '#' + String(est.nroEstab).padStart(3, '0') + ' - ' : ''}${est.nombreEstablecimiento} (${est.organismo})`;
  }
  if (infoCuit) infoCuit.textContent = `CUIT: ${est.cuit || 'S/D'}`;
  if (infoLoc) infoLoc.textContent = `Localidad: ${est.localidad || 'S/D'}`;

  // Alerta preventiva si es el mismo de la última subida
  if (alertaMismo) {
    const esMismoAnterior = Boolean(AppState.ultimoEstabSubidoId && est.id === AppState.ultimoEstabSubidoId);
    alertaMismo.style.display = esMismoAnterior ? 'block' : 'none';
  }
}

function generarOpcionesActividades(selectedId) {
  let opts = '';
  Object.values(CATALOGO_ACTIVIDADES).forEach(cat => {
    const isSel = (cat.id === selectedId) ? 'selected' : '';
    opts += `<option value="${cat.id}" ${isSel}>${cat.icono} ${cat.nombre} (${cat.codigo})</option>`;
  });
  if (AppState.customActivities && AppState.customActivities.length > 0) {
    AppState.customActivities.forEach(custom => {
      const isSel = (custom.id === selectedId) ? 'selected' : '';
      opts += `<option value="${custom.id}" ${isSel}>📌 ${custom.nombre}</option>`;
    });
  }
  return opts;
}

async function manejarArchivosSubidaRapida(files) {
  if (!files || files.length === 0) return;
  const fileArray = Array.from(files);

  const nuevosItems = [];

  for (let i = 0; i < fileArray.length; i++) {
    const file = fileArray[i];
    const ext = (file.name && file.name.includes('.')) ? file.name.substring(file.name.lastIndexOf('.') + 1).toLowerCase() : 'pdf';
    const blobUrl = URL.createObjectURL(file);

    // Extracción preliminar de metadatos solo desde el nombre de archivo (sin usar ninguna sede pre-seleccionada)
    const metaNombre = extraerMetadataDeNombreArchivo(file.name);
    const hoyIso = new Date().toISOString().slice(0, 10);
    const fechaIso = (metaNombre && metaNombre.fechaIso) ? metaNombre.fechaIso : hoyIso;
    const fechaDdmmaaa = formatearFechaDdmmaaa(fechaIso);

    // Tipo preliminar por nombre
    const tipoPreliminar = (metaNombre && metaNombre.tipoActividad) ? metaNombre.tipoActividad : detectarTipoActividadDeTexto('', file.name);

    // Detección preliminar de Organismo + Sede SOLO desde el nombre del archivo (si no coincide, queda vacío)
    const detPrelim = detectarOrganismoYSedeDeDocumento('', file.name, null);
    const matchEst = detPrelim.estMatch || null;

    const item = {
      id: 'batch_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8),
      file: file,
      blobUrl: blobUrl,
      originalName: file.name,
      size: file.size,
      ext: ext,
      type: file.type || (ext === 'pdf' ? 'application/pdf' : 'image/jpeg'),
      base64: null,
      previewUrl: null,
      numPages: 0,
      fecha: fechaIso,
      fechaDdmmaaa: fechaDdmmaaa,
      fechaDetectada: (metaNombre && metaNombre.fechaIso) ? fechaDdmmaaa : null,
      origenFecha: (metaNombre && metaNombre.fechaIso) ? 'nombre del archivo' : null,
      fechaFijadaPorNombre: Boolean(metaNombre && metaNombre.fechaIso),
      actTipo: tipoPreliminar ? tipoPreliminar.id : 'confeccion_rgrl',
      actDetectada: tipoPreliminar ? tipoPreliminar.nombre : null,
      actDetectadaPorNombre: Boolean(metaNombre && metaNombre.tipoActividad),
      actividadesExtra: [],
      mostrarExtras: false,
      cuitDetectado: detPrelim.cuitDetectado || '',
      organismo: matchEst ? matchEst.organismo : (detPrelim.organismoDetectado || ''),
      nroEstabDetectado: detPrelim.nroEstabDetectado || null,
      estIdDetectado: matchEst ? matchEst.id : null,
      estId: matchEst ? matchEst.id : '',
      sedeDetectadaAuto: Boolean(matchEst),
      sedeManual: false,
      estNombreDetectado: matchEst ? `${matchEst.nombreEstablecimiento} (${matchEst.organismo})` : null,
      detalle: '',
      preventor: '',
      observaciones: '',
      ocrStatus: 'processing', // 'processing' | 'done' | 'error'
      uploadStatus: 'pending' // 'pending' | 'uploading' | 'success' | 'error'
    };

    fastBatchItems.push(item);
    nuevosItems.push(item);
    if (!fastPreviewUid) fastPreviewUid = item.id;
  }

  // Renderizar la cola y el visor al lado inmediatamente
  renderFastBatchList();
  renderPreviewMasivaLegajo(true);

  // Resetear el input file para permitir seleccionar los mismos archivos o más
  const fileInput = document.getElementById('fast-file-input');
  if (fileInput) fileInput.value = '';

  // Iniciar procesamiento OCR/IA en segundo plano para cada archivo añadido
  for (let j = 0; j < nuevosItems.length; j++) {
    procesarOcrItemLote(nuevosItems[j]);
  }
}
window.manejarArchivosSubidaRapida = manejarArchivosSubidaRapida;

async function procesarOcrItemLote(item) {
  try {
    // 1. Leer Base64
    const reader = new FileReader();
    reader.onload = async (e) => {
      const result = e.target.result;
      const commaIndex = result.indexOf(',');
      item.base64 = commaIndex !== -1 ? result.substring(commaIndex + 1) : result;

      let extractedText = '';
      let fechaEncontrada = null;
      let origenFecha = '';
      let tipoGemini = null;
      let numPages = 0;
      let pdfDocCached = null;
      let gem = null;

      try {
        const isPdf = (item.type === 'application/pdf') || (item.ext === 'pdf') || (item.originalName && item.originalName.toLowerCase().endsWith('.pdf'));

        // 0. Contar páginas y SIEMPRE extraer texto de páginas 1–3 del PDF (clave para detectar CUIT, Organismo y N° Estab)
        if (isPdf && typeof item.file.arrayBuffer === 'function' && window.pdfjsLib) {
          try {
            const arrayBuffer = await item.file.arrayBuffer();
            const typedArray = new Uint8Array(arrayBuffer);
            pdfDocCached = await pdfjsLib.getDocument({ data: typedArray }).promise;
            numPages = pdfDocCached.numPages || 0;
            item.numPages = numPages;
            const maxPagsTexto = Math.min(pdfDocCached.numPages, 3);
            for (let p = 1; p <= maxPagsTexto; p++) {
              const page = await pdfDocCached.getPage(p);
              const textContent = await page.getTextContent();
              extractedText += textContent.items.map(it => it.str).join(' ') + ' ';
            }
          } catch (errCount) {
            console.warn('Aviso lectura texto páginas lote:', errCount);
          }
        }

        // 1. PRIORIDAD: Análisis con Gemini IA (misma API que IAPSER Gerenciadas)
        const mime = item.type || (isPdf ? 'application/pdf' : 'image/jpeg');
        gem = await analizarDocumentoConGemini(item.base64, mime, item.originalName, numPages);
        if (gem) {
          item.ocrSource = 'gemini';
          item.ocrMotivo = gem.motivo || '';
          if (gem.tipoActividad && CATALOGO_ACTIVIDADES[gem.tipoActividad]) {
            tipoGemini = CATALOGO_ACTIVIDADES[gem.tipoActividad];
          }
          if (gem.fecha) {
            fechaEncontrada = gem.fecha;
            origenFecha = 'Gemini IA';
          }
        }

        // 2. RESPALDO LOCAL (PDF.js + Tesseract) solo si falta tipo, fecha o texto digital
        if (!tipoGemini || !fechaEncontrada || extractedText.trim().length < 20) {
          if (isPdf && pdfDocCached) {
            if (!fechaEncontrada && extractedText.trim().length > 30) {
              fechaEncontrada = buscarFechasEnTexto(extractedText);
              if (fechaEncontrada) origenFecha = 'interior del PDF';
            }

            // Si no hay texto digital o no se halló fecha, probar OCR sobre página 1 escaneada
            if ((!fechaEncontrada || extractedText.trim().length < 20) && window.Tesseract) {
              const page1 = await pdfDocCached.getPage(1);
              const viewport = page1.getViewport({ scale: 2.0 });
              const canvas = document.createElement('canvas');
              const context = canvas.getContext('2d');
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              await page1.render({ canvasContext: context, viewport: viewport }).promise;

              const ocrRes = await Tesseract.recognize(canvas, 'spa');
              if (ocrRes && ocrRes.data && ocrRes.data.text) {
                extractedText += ' ' + ocrRes.data.text;
                if (!fechaEncontrada) {
                  const fOcr = buscarFechasEnTexto(ocrRes.data.text);
                  if (fOcr) {
                    fechaEncontrada = fOcr;
                    origenFecha = 'OCR en escaneo';
                  }
                }
              }
            }
          } else if (!isPdf && window.Tesseract) {
            // Imagen directa JPG / PNG
            const ocrResImg = await Tesseract.recognize(item.file, 'spa');
            if (ocrResImg && ocrResImg.data && ocrResImg.data.text) {
              extractedText = ocrResImg.data.text;
              if (!fechaEncontrada) {
                fechaEncontrada = buscarFechasEnTexto(extractedText);
                if (fechaEncontrada) origenFecha = 'OCR en imagen';
              }
            }
          }
        }
      } catch(errOcr) {
        console.warn('Aviso en OCR para', item.originalName, errOcr);
      }

      // Aplicar Fecha: Gemini IA prevalece sobre nombre de archivo; si fue OCR local, respeta fecha del nombre
      if (origenFecha === 'Gemini IA' && fechaEncontrada) {
        item.fecha = fechaEncontrada;
        item.fechaDdmmaaa = formatearFechaDdmmaaa(fechaEncontrada);
        item.fechaDetectada = item.fechaDdmmaaa;
        item.origenFecha = origenFecha;
      } else if (item.fechaFijadaPorNombre) {
        console.log('Fecha de item lote conservada desde nombre de archivo:', item.fechaDdmmaaa);
      } else if (fechaEncontrada) {
        item.fecha = convertirDdmmaaaAIso(fechaEncontrada);
        item.fechaDdmmaaa = formatearFechaDdmmaaa(fechaEncontrada);
        item.fechaDetectada = item.fechaDdmmaaa;
        item.origenFecha = origenFecha;
      }

      // Aplicar Tipo de Documento: Gemini IA prevalece porque lee el contenido y páginas reales
      if (tipoGemini) {
        item.actTipo = tipoGemini.id;
        item.actDetectada = tipoGemini.nombre;
      } else if (item.actDetectadaPorNombre) {
        console.log('Tipo de actividad de lote conservado desde nombre de archivo:', item.actDetectada);
      } else {
        const detectada = detectarTipoActividadDeTexto(extractedText, item.originalName, numPages);
        if (detectada) {
          item.actTipo = detectada.id;
          item.actDetectada = detectada.nombre;
        }
      }

      // Detectar Organismo y Establecimiento por documento (a priori, sin sede global ni fallback a #001)
      if (!item.sedeManual) {
        const detSede = detectarOrganismoYSedeDeDocumento(extractedText, item.originalName, gem);
        if (detSede.cuitDetectado) item.cuitDetectado = detSede.cuitDetectado;
        if (detSede.nroEstabDetectado) item.nroEstabDetectado = detSede.nroEstabDetectado;
        if (detSede.estMatch) {
          item.organismo = detSede.estMatch.organismo;
          item.estId = detSede.estMatch.id;
          item.estIdDetectado = detSede.estMatch.id;
          item.estNombreDetectado = `${detSede.estMatch.nombreEstablecimiento} (${detSede.estMatch.organismo})`;
          item.sedeDetectadaAuto = true;
        } else if (detSede.organismoDetectado) {
          item.organismo = detSede.organismoDetectado;
          // No asignamos #001 automáticamente si no se identificó la sede específica
        }
      }

      // Detectar si el PDF es un documento consolidado con múltiples informes/estudios (ej. Índice con Informe + Agua + Carga de Fuego)
      try {
        const multi = await detectarActividadesMultiplesEnPdf(pdfDocCached, item, gem);
        if (multi && multi.length >= 2) {
          let principal = multi.includes('informe_tecnico') ? 'informe_tecnico' : (multi.includes(item.actTipo) ? item.actTipo : multi[0]);
          item.actTipo = principal;
          if (CATALOGO_ACTIVIDADES[principal]) {
            item.actDetectada = CATALOGO_ACTIVIDADES[principal].nombre;
          }
          item.actividadesExtra = multi.filter(t => t !== principal && t !== 'constancia_visita');
          item.mostrarExtras = true;
        }
      } catch (errMulti) {
        console.warn('Aviso detección multi-documento:', errMulti);
      }

      item.ocrStatus = 'done';

      // Actualizar badge del motor en el modal si Gemini respondió
      const motorBadge = document.getElementById('fast-motor-badge');
      if (motorBadge && _geminiLegajoDisponible === true) {
        motorBadge.innerHTML = '✨ <strong>Motor activo: Gemini IA</strong> + lectura de PDF local (cada archivo detecta su propio Organismo y Establecimiento).';
      }

      // Actualizar tarjeta del item
      actualizarCardItemLote(item);
    };
    reader.readAsDataURL(item.file);
  } catch(err) {
    console.error('Error general en procesamiento de item:', err);
    item.ocrStatus = 'error';
    actualizarCardItemLote(item);
  }
}

async function detectarActividadesMultiplesEnPdf(pdfDoc, item, gem) {
  const encontrados = new Set();

  // 1. Si Gemini devolvió actividadesIncluidas, incorporarlas
  if (gem && Array.isArray(gem.actividadesIncluidas)) {
    gem.actividadesIncluidas.forEach(t => {
      if (CATALOGO_ACTIVIDADES[t]) encontrados.add(t);
    });
  }

  // 2. Inspeccionar la página 1 (carátula / índice) del PDF para detectar paquetes consolidados
  if (pdfDoc && typeof pdfDoc.getPage === 'function') {
    try {
      const page1 = await pdfDoc.getPage(1);
      const tc = await page1.getTextContent();
      const txtP1 = tc.items.map(it => it.str).join(' ');
      const normP1 = txtP1.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

      const tieneIndice = /\b(indice|contenido|sumario)\b/.test(normP1);
      const reglasIndice = [
        { id: 'informe_tecnico', re: /informe\s+tecnico(\s+de\s+higiene\s+y\s+seguridad)?|informe\s+fotografico|relevamiento\s+general/ },
        { id: 'analisis_agua', re: /analisis\s+de\s+agua|estudio\s+de\s+agua|bacteriologico|fisico[\s-]?quimico/ },
        { id: 'carga_fuego', re: /carga\s+de\s+fuego/ },
        { id: 'medicion_iluminacion', re: /medicion\s+de\s+iluminacion|estudio\s+de\s+iluminacion|res\.?\s*(srt\s*)?84\/12/ },
        { id: 'medicion_pat', re: /puesta\s+a\s+tierra|res\.?\s*(srt\s*)?900\/15/ },
        { id: 'medicion_ruido', re: /medicion\s+de\s+ruido|res\.?\s*(srt\s*)?85\/12/ },
        { id: 'res_886', re: /ergonom|res\.?\s*(srt\s*)?886\/15/ },
        { id: 'confeccion_rgrl', re: /\brgrl\b|relevamiento\s+general\s+de\s+riesgos/ },
        { id: 'confeccion_rar', re: /\brar\b|agentes\s+de\s+riesgo/ },
        { id: 'simulacro', re: /simulacro\s+de\s+evacuacion|informe\s+de\s+simulacro/ },
        { id: 'constancia_visita', re: /constancias?\s+de\s+visitas?/ }
      ];

      const halladosP1 = [];
      reglasIndice.forEach(r => {
        if (r.re.test(normP1)) halladosP1.push(r.id);
      });

      // Solo considerar consolidado por carátula si hay índice explícito o >= 2 estudios técnicos en portada
      const tecnicosP1 = halladosP1.filter(id => id !== 'constancia_visita');
      if (tieneIndice && halladosP1.length >= 2) {
        halladosP1.forEach(id => encontrados.add(id));
      } else if (tecnicosP1.length >= 2) {
        tecnicosP1.forEach(id => encontrados.add(id));
      }
    } catch (e) {
      console.warn('Aviso lectura índice página 1:', e);
    }
  }

  return Array.from(encontrados);
}

const ACTIVIDADES_EXTRA_CONSOLIDADAS = [
  'informe_tecnico',
  'analisis_agua',
  'carga_fuego',
  'constancia_visita',
  'medicion_iluminacion',
  'medicion_pat',
  'medicion_ruido',
  'res_886',
  'capacitaciones',
  'simulacro',
  'confeccion_rgrl',
  'confeccion_rar'
];

function renderExtrasHtmlItemLote(item) {
  const extras = Array.isArray(item.actividadesExtra) ? item.actividadesExtra : [];
  if (!item.mostrarExtras && extras.length === 0) {
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;padding-top:2px;">
        <button type="button" onclick="toggleMostrarExtrasLote('${item.id}')" style="background:none;border:none;color:#0F4C5C;font-size:11px;font-weight:600;cursor:pointer;padding:0;display:inline-flex;align-items:center;gap:5px;">
          <i class="fa-solid fa-layer-group"></i> + Este PDF incluye otros documentos (ej. Agua, Carga de Fuego...)
        </button>
      </div>
    `;
  }

  const chipsHtml = ACTIVIDADES_EXTRA_CONSOLIDADAS
    .filter(id => id !== item.actTipo && CATALOGO_ACTIVIDADES[id])
    .map(id => {
      const cat = CATALOGO_ACTIVIDADES[id];
      const checked = extras.includes(id);
      return `
        <button type="button" onclick="toggleActividadExtraLote('${item.id}', '${id}')" style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:12px;font-size:10.5px;font-weight:600;cursor:pointer;border:1px solid ${checked ? '#059669' : '#CBD5E1'};background:${checked ? '#ECFDF5' : '#FFFFFF'};color:${checked ? '#065F46' : '#475569'};transition:all 0.15s;">
          <span>${checked ? '✓' : '+'}</span>
          <span>${cat.icono} ${escapeHtml(cat.nombre)}</span>
        </button>
      `;
    }).join('');

  return `
    <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:4px;padding:7px 9px;display:flex;flex-direction:column;gap:5px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <span style="font-size:11px;font-weight:700;color:#92400E;display:inline-flex;align-items:center;gap:5px;">
          <i class="fa-solid fa-layer-group"></i> También impacta en el módulo (${extras.length} adicional${extras.length === 1 ? '' : 'es'}):
        </span>
        <span style="font-size:10px;color:#B45309;">El PDF se sube 1 vez; las adicionales quedan registradas con observación de referencia.</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;">
        ${chipsHtml}
      </div>
    </div>
  `;
}

function toggleMostrarExtrasLote(itemId) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item) return;
  item.mostrarExtras = !item.mostrarExtras;
  const cont = document.getElementById(`container-extras-${item.id}`);
  if (cont) cont.innerHTML = renderExtrasHtmlItemLote(item);
}
window.toggleMostrarExtrasLote = toggleMostrarExtrasLote;

function toggleActividadExtraLote(itemId, actId) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item) return;
  if (!Array.isArray(item.actividadesExtra)) item.actividadesExtra = [];
  const idx = item.actividadesExtra.indexOf(actId);
  if (idx >= 0) {
    item.actividadesExtra.splice(idx, 1);
  } else {
    item.actividadesExtra.push(actId);
  }
  const cont = document.getElementById(`container-extras-${item.id}`);
  if (cont) cont.innerHTML = renderExtrasHtmlItemLote(item);
  actualizarPreviewItemLote(item);
}
window.toggleActividadExtraLote = toggleActividadExtraLote;

function obtenerOrganismosUnicosLegajo() {
  const setOrgs = new Set();
  Object.values(AppState.establecimientos || {}).forEach(e => {
    if (e && e.organismo && String(e.organismo).trim()) {
      setOrgs.add(String(e.organismo).trim());
    }
  });
  return Array.from(setOrgs).sort((a, b) => a.localeCompare(b, 'es'));
}

function obtenerEstablecimientosPorOrganismo(organismo) {
  if (!organismo) return [];
  return Object.values(AppState.establecimientos || {})
    .filter(e => e && (e.organismo === organismo || sonOrganismosCoincidentes(e.organismo, organismo)))
    .sort((a, b) => {
      const na = parseInt(a.nroEstab, 10) || 999999;
      const nb = parseInt(b.nroEstab, 10) || 999999;
      if (na !== nb) return na - nb;
      return String(a.nombreEstablecimiento || '').localeCompare(String(b.nombreEstablecimiento || ''), 'es');
    });
}

function normalizarTextoDeteccionSede(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALIAS_ORGANISMOS_DETECCION = [
  { re: /\b(jefatura\s+de\s+la?\s*policia|policia\s+de\s+(la\s+provincia\s+de\s+)?entre\s+rios|policia\s+de\s+er)\b|^pol[_\-\s\d]/i, hint: 'policia' },
  { re: /\bministerio\s+de\s+salud\b|\bhospital\b|\bcentro\s+de\s+salud\b/i, hint: 'ministerio de salud' },
  { re: /\bsecretaria\s+de\s+energia\b/i, hint: 'energia' },
  { re: /\bministerio\s+de\s+gobierno\b/i, hint: 'ministerio de gobierno' },
  { re: /\badministradora\s+tributaria|\bater\b/i, hint: 'administradora tributaria' },
  { re: /\bcaja\s+de\s+jubilaciones\b/i, hint: 'caja de jubilaciones' },
  { re: /\bente\s+de\s+promocion\b|\burdinarrain\b/i, hint: 'urdinarrain' },
  { re: /\bicab\b|\bbromatologia\b/i, hint: 'bromatologia' },
  { re: /\btribunal\s+de\s+cuentas\b/i, hint: 'tribunal de cuentas' },
  { re: /\buader\b|\buniversidad\s+autonoma\b/i, hint: 'universidad' }
];

function resolverOrganismoEnTexto(orgsCandidatos, textoPrioritario, textoCompleto, nombreArchivo, gem) {
  if (!orgsCandidatos || orgsCandidatos.length === 0) return '';
  if (orgsCandidatos.length === 1) return orgsCandidatos[0];

  const matchPorFuente = (rawStr, normStr) => {
    if (!normStr) return '';
    // a) Coincidencia exacta por nombre normalizado de organismo
    for (const o of orgsCandidatos) {
      const oNorm = normalizarTextoDeteccionSede(o);
      if (oNorm && normStr.includes(oNorm)) return o;
    }
    // b) Alias específicos
    for (const al of ALIAS_ORGANISMOS_DETECCION) {
      if (al.re.test(normStr) || al.re.test(rawStr || '')) {
        const hit = orgsCandidatos.find(o => normalizarTextoDeteccionSede(o).includes(al.hint));
        if (hit) return hit;
      }
    }
    return '';
  };

  // Prioridad 1: Gemini IA
  if (gem && gem.organismo) {
    const gemNorm = normalizarTextoDeteccionSede(gem.organismo);
    const exactGem = orgsCandidatos.find(o => o === gem.organismo || sonOrganismosCoincidentes(o, gem.organismo));
    if (exactGem) return exactGem;
    const aliasGem = matchPorFuente(gem.organismo, gemNorm);
    if (aliasGem) return aliasGem;
  }

  // Prioridad 2: Nombre de archivo -> primeros ~700 chars del PDF (carátula / empresa) -> texto completo
  const nomNorm = normalizarTextoDeteccionSede(nombreArchivo || '');
  const porNombre = matchPorFuente(nombreArchivo || '', nomNorm);
  if (porNombre) return porNombre;

  const prioNorm = normalizarTextoDeteccionSede(textoPrioritario || '');
  const porCabecera = matchPorFuente(textoPrioritario || '', prioNorm);
  if (porCabecera) return porCabecera;

  const compNorm = normalizarTextoDeteccionSede(textoCompleto || '');
  const porCuerpo = matchPorFuente(textoCompleto || '', compNorm);
  if (porCuerpo) return porCuerpo;

  return '';
}

function detectarOrganismoYSedeDeDocumento(textoPdf, nombreArchivo, gem) {
  const todosEst = Object.values(AppState.establecimientos || {});
  const corpusRaw = `${textoPdf || ''} ${nombreArchivo || ''}`;
  const textoNorm = normalizarTextoDeteccionSede(textoPdf || '');
  const textoPrioritario = String(textoPdf || '').slice(0, 700);

  // 1. Detectar CUIT (priorizar Gemini IA)
  let cuitDetectado = '';
  if (gem && gem.cuit) {
    cuitDetectado = String(gem.cuit).replace(/\D/g, '');
  }
  if (!cuitDetectado || cuitDetectado.length !== 11) {
    const mCuit = corpusRaw.match(/\b(20|23|24|27|30|33|34)[-\s]?(\d{8})[-\s]?(\d)\b/);
    if (mCuit) cuitDetectado = `${mCuit[1]}${mCuit[2]}${mCuit[3]}`;
  }

  // 2. Detectar N° de Establecimiento (priorizar Gemini IA -> prefijo explícito en PDF -> nombre archivo)
  let nroEstabDetectado = '';
  if (gem && gem.nroEstab !== undefined && gem.nroEstab !== null && String(gem.nroEstab).trim() !== '') {
    const nGem = parseInt(String(gem.nroEstab).replace(/\D/g, ''), 10);
    if (!isNaN(nGem) && nGem > 0) nroEstabDetectado = String(nGem);
  }
  if (!nroEstabDetectado && textoPdf) {
    const mNro = textoPdf.match(/(?:ESTAB(?:LECIMIENTO)?|EST\.?|SEDE|DEPENDENCIA)(?:\s*(?:N(?:RO|º|°)?|#))?[\s.:#-]*0*([0-9]{1,4})\b/i);
    if (mNro) {
      const nVal = parseInt(mNro[1], 10);
      if (!isNaN(nVal) && nVal > 0 && !(nVal >= 2020 && nVal <= 2035)) {
        nroEstabDetectado = String(nVal);
      }
    }
  }
  if (!nroEstabDetectado && nombreArchivo) {
    const metaNom = extraerMetadataDeNombreArchivo(nombreArchivo);
    if (metaNom && metaNom.nroEstab) nroEstabDetectado = String(metaNom.nroEstab);
  }

  // 3. Obtener TODOS los organismos que comparten el CUIT detectado (no usar .find(), varios organismos provinciales comparten 30-67119808-1)
  const orgsUnicos = obtenerOrganismosUnicosLegajo();
  let orgsPorCuit = [];
  if (cuitDetectado && cuitDetectado.length === 11) {
    const setCuitOrgs = new Set();
    todosEst.forEach(e => {
      if (e && e.organismo && String(e.cuit || '').replace(/\D/g, '') === cuitDetectado) {
        setCuitOrgs.add(e.organismo);
      }
    });
    orgsPorCuit = Array.from(setCuitOrgs);
  }

  const orgsCandidatos = orgsPorCuit.length > 0 ? orgsPorCuit : orgsUnicos;
  let organismoDetectado = '';

  if (orgsPorCuit.length === 1) {
    organismoDetectado = orgsPorCuit[0];
  } else {
    // Desambiguar entre los candidatos usando Gemini IA -> nombre archivo -> cabecera PDF -> cuerpo PDF
    organismoDetectado = resolverOrganismoEnTexto(orgsCandidatos, textoPrioritario, textoPdf || '', nombreArchivo || '', gem);
  }

  // Prioridad 3: Si el CUIT es compartido y el texto/nombre no alcanzó para desambiguar, usar el N° de establecimiento
  if (!organismoDetectado && orgsPorCuit.length > 1 && nroEstabDetectado) {
    const nBusc = parseInt(nroEstabDetectado, 10);
    const conEseNro = todosEst.filter(e =>
      orgsPorCuit.includes(e.organismo) && parseInt(e.nroEstab, 10) === nBusc
    );
    const orgsConNro = Array.from(new Set(conEseNro.map(e => e.organismo)));
    if (orgsConNro.length === 1) {
      organismoDetectado = orgsConNro[0];
    } else if (conEseNro.length > 1 && textoNorm.length > 20) {
      const stopWords = new Set(['parana', 'entre', 'rios', 'calle', 'avenida', 'ruta', 'estab', 'establecimiento', 'direccion', 'general', 'division', 'seccion', 'jefatura', 'policia', 'provincia', 'depto', 'departamento', 'sin', 'data', 'norte', 'sur', 'este', 'oeste', 'casa', 'central', 'oficina', 'dependencia']);
      let mejor = null;
      let mejorScore = 0;
      for (const e of conEseNro) {
        const refNom = normalizarTextoDeteccionSede(`${e.nombreEstablecimiento || ''} ${e.domicilio || ''} ${e.localidad || ''}`);
        const tokens = refNom.split(' ').filter(t => t.length >= 4 && !stopWords.has(t));
        let hits = 0;
        for (const t of tokens) {
          if (textoNorm.includes(t)) hits++;
        }
        if (hits > mejorScore) {
          mejorScore = hits;
          mejor = e;
        }
      }
      if (mejor && mejorScore > 0) {
        organismoDetectado = mejor.organismo;
      }
    }
  }

  // 4. Resolver establecimiento estrictamente dentro del Organismo detectado
  let estMatch = null;
  if (organismoDetectado) {
    const pool = obtenerEstablecimientosPorOrganismo(organismoDetectado);
    if (nroEstabDetectado) {
      const nBusc = parseInt(nroEstabDetectado, 10);
      estMatch = pool.find(e => parseInt(e.nroEstab, 10) === nBusc) || null;
    }
    // Si no hubo match por número y hay texto del PDF, intentar coincidencia por nombre/domicilio distintivo
    if (!estMatch && textoNorm && textoNorm.length > 30) {
      const stopWords = new Set(['parana', 'entre', 'rios', 'calle', 'avenida', 'ruta', 'estab', 'establecimiento', 'direccion', 'general', 'division', 'seccion', 'jefatura', 'policia', 'provincia', 'depto', 'departamento', 'sin', 'data', 'norte', 'sur', 'este', 'oeste', 'casa', 'central', 'oficina', 'dependencia']);
      let mejor = null;
      let mejorScore = 0;
      for (const e of pool) {
        const refNom = normalizarTextoDeteccionSede(`${e.nombreEstablecimiento || ''} ${e.domicilio || ''}`);
        const tokens = refNom.split(' ').filter(t => t.length >= 5 && !stopWords.has(t));
        if (tokens.length === 0) continue;
        let hits = 0;
        for (const t of tokens) {
          if (textoNorm.includes(t)) hits++;
        }
        if (hits >= 2 && hits > mejorScore) {
          mejorScore = hits;
          mejor = e;
        }
      }
      if (mejor) estMatch = mejor;
    }
  } else if (nroEstabDetectado) {
    // Si no se detectó organismo: solo resolver si existe una ÚNICA sede con ese número
    const nBusc = parseInt(nroEstabDetectado, 10);
    const matches = todosEst.filter(e => parseInt(e.nroEstab, 10) === nBusc);
    if (matches.length === 1) {
      estMatch = matches[0];
      organismoDetectado = estMatch.organismo;
    }
  }

  return {
    cuitDetectado,
    organismoDetectado,
    nroEstabDetectado,
    estMatch
  };
}
window.detectarOrganismoYSedeDeDocumento = detectarOrganismoYSedeDeDocumento;

function obtenerSedeDeItemLote(item) {
  if (item && item.estId && AppState.establecimientos[item.estId]) {
    return AppState.establecimientos[item.estId];
  }
  return null;
}

function generarOpcionesOrganismosItemLote(selectedOrg) {
  const orgs = obtenerOrganismosUnicosLegajo();
  let html = `<option value="">— Seleccionar organismo —</option>`;
  html += orgs.map(org => {
    const isSel = selectedOrg && (org === selectedOrg || sonOrganismosCoincidentes(org, selectedOrg));
    return `<option value="${escapeHtml(org)}" ${isSel ? 'selected' : ''}>${escapeHtml(org)}</option>`;
  }).join('');
  return html;
}

function generarOpcionesSedesPorOrganismoItemLote(organismo, selectedEstId) {
  if (!organismo) {
    return `<option value="">— Primero elegí un organismo —</option>`;
  }
  const pool = obtenerEstablecimientosPorOrganismo(organismo);
  let html = `<option value="">— Seleccionar establecimiento (${pool.length}) —</option>`;
  html += pool.map(e => {
    const nro = e.nroEstab ? `#${String(e.nroEstab).padStart(3, '0')} - ` : '';
    const loc = e.localidad ? ` (${e.localidad})` : '';
    const sel = (e.id === selectedEstId) ? 'selected' : '';
    return `<option value="${escapeHtml(e.id)}" ${sel}>${escapeHtml(nro + e.nombreEstablecimiento + loc)}</option>`;
  }).join('');
  return html;
}

function cambiarOrganismoItemLote(itemId, newOrg) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item) return;
  item.organismo = newOrg || '';
  item.sedeManual = true;
  item.sedeDetectadaAuto = false;

  const pool = obtenerEstablecimientosPorOrganismo(item.organismo);
  item.estId = (pool.length === 1) ? pool[0].id : '';

  const selSede = document.getElementById(`select-sede-${item.id}`);
  if (selSede) {
    selSede.innerHTML = generarOpcionesSedesPorOrganismoItemLote(item.organismo, item.estId);
    selSede.value = item.estId;
    selSede.disabled = !item.organismo;
  }

  actualizarEstadoSedeCardLote(item);
  actualizarPreviewItemLote(item);
}
window.cambiarOrganismoItemLote = cambiarOrganismoItemLote;

function cambiarSedeItemLote(itemId, newEstId) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item) return;
  item.sedeManual = true;
  if (newEstId && AppState.establecimientos[newEstId]) {
    item.estId = newEstId;
    item.organismo = AppState.establecimientos[newEstId].organismo;
    item.sedeDetectadaAuto = Boolean(item.estIdDetectado && item.estIdDetectado === newEstId);
    const selOrg = document.getElementById(`select-org-${item.id}`);
    if (selOrg && selOrg.value !== item.organismo) {
      selOrg.value = item.organismo;
    }
  } else {
    item.estId = '';
    item.sedeDetectadaAuto = false;
  }
  actualizarEstadoSedeCardLote(item);
  actualizarPreviewItemLote(item);
}
window.cambiarSedeItemLote = cambiarSedeItemLote;

function actualizarEstadoSedeCardLote(item) {
  const card = document.getElementById(`item-card-${item.id}`);
  const estItem = obtenerSedeDeItemLote(item);
  if (card) {
    card.classList.toggle('sede-ok', Boolean(estItem));
    card.classList.toggle('missing-sede', !estItem);
  }
  const sedeStatusEl = document.getElementById(`sede-status-lbl-${item.id}`);
  if (sedeStatusEl) {
    if (estItem && item.sedeDetectadaAuto) {
      sedeStatusEl.innerHTML = `<span style="color:#065F46;font-weight:700;">🎯 Detectada automáticamente</span>`;
    } else if (estItem) {
      sedeStatusEl.innerHTML = `<span style="color:#0F4C5C;font-weight:700;">✓ Sede seleccionada</span>`;
    } else if (item.organismo) {
      sedeStatusEl.innerHTML = `<span style="color:#B45309;font-weight:700;">⚠ Elegí el establecimiento</span>`;
    } else {
      sedeStatusEl.innerHTML = `<span style="color:#B45309;font-weight:700;">⚠ Elegí organismo y establecimiento</span>`;
    }
  }
}

function actualizarThumbItemLote(item) {
  // Vista previa ahora se muestra en el panel lateral completo (.pdf-pane)
}

function renderOcrBadgeHtmlLote(item) {
  if (item.ocrStatus === 'processing') {
    return `<span id="ocr-badge-${item.id}" class="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full"><i class="fa-solid fa-spinner fa-spin text-amber-600"></i> Analizando IA...</span>`;
  }
  if (item.actDetectada || item.fechaDetectada || item.nroEstabDetectado || item.ocrSource === 'gemini') {
    let desc = [];
    if (item.ocrSource === 'gemini') desc.push('Gemini IA');
    if (item.nroEstabDetectado) desc.push(`Sede #${item.nroEstabDetectado}`);
    if (item.actDetectada) desc.push(`${item.actDetectada}`);
    if (item.fechaDetectada) desc.push(`${formatearFechaDdmmaaa(item.fechaDetectada)}`);
    const badgeCls = item.ocrSource === 'gemini'
      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
      : 'text-purple-800 bg-purple-50 border-purple-200';
    const iconCls = item.ocrSource === 'gemini' ? 'text-emerald-600' : 'text-purple-600';
    const titleTip = item.ocrSource === 'gemini'
      ? `Gemini IA${item.ocrMotivo ? ': ' + item.ocrMotivo : ''}`
      : 'Detectado por nombre / PDF local';
    return `<span id="ocr-badge-${item.id}" class="inline-flex items-center gap-1 text-[11px] font-semibold ${badgeCls} border px-2 py-0.5 rounded-full" title="${escapeHtml(titleTip)}"><i class="fa-solid fa-wand-magic-sparkles ${iconCls}"></i> ${escapeHtml(desc.join(' • '))}</span>`;
  }
  return `<span id="ocr-badge-${item.id}" class="inline-flex items-center gap-1 text-[11px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">Manual</span>`;
}

function renderFastBatchList() {
  const container = document.getElementById('fast-batch-list');
  const countBadge = document.getElementById('fast-batch-count');
  const btnTxt = document.getElementById('btn-fast-guardar-lote-txt');
  if (!container) return;

  const count = fastBatchItems.length;
  if (countBadge) countBadge.textContent = count;
  if (btnTxt) btnTxt.textContent = `Guardar y Subir Bloque (${count})`;

  if (count === 0) {
    container.innerHTML = `
      <div id="fast-batch-empty-placeholder" class="p-8 text-center text-slate-400 bg-slate-50/80 border border-dashed border-slate-200 rounded-xl">
        <i class="fa-solid fa-folder-open text-3xl mb-2 text-slate-300"></i>
        <p class="text-xs font-medium">Aún no agregaste documentos a este bloque.</p>
        <p class="text-[11px] text-slate-400 mt-0.5">Arrastrá archivos en la zona superior o hacé clic en "Agregar más archivos".</p>
      </div>
    `;
    return;
  }

  let html = '';
  fastBatchItems.forEach((item) => {
    const estItem = obtenerSedeDeItemLote(item);
    const isPdf = (item.ext === 'pdf');
    const iconClass = isPdf ? 'fa-solid fa-file-pdf text-red-600' : 'fa-solid fa-file-image text-emerald-600';
    const sizeKb = Math.round(item.size / 1024);
    const pagMeta = isPdf && item.numPages > 0 ? ` · ${item.numPages} ${item.numPages === 1 ? 'pág' : 'págs'}` : '';
    const cuitMeta = item.cuitDetectado ? ` · CUIT ${item.cuitDetectado}` : '';

    const codedName = estItem
      ? generarCodigoArchivo(estItem.organismo, estItem.nroEstab, item.actTipo, item.fecha, item.detalle || 'Informe', item.ext)
      : 'Asigná Organismo y Establecimiento para generar el nombre';

    const ocrBadgeHtml = renderOcrBadgeHtmlLote(item);

    let uploadStatusHtml = '';
    if (item.uploadStatus === 'uploading') {
      uploadStatusHtml = `<span class="text-xs font-bold text-blue-600 flex items-center gap-1"><i class="fa-solid fa-spinner fa-spin"></i> Subiendo...</span>`;
    } else if (item.uploadStatus === 'success') {
      uploadStatusHtml = `<span class="text-xs font-bold text-emerald-600 flex items-center gap-1"><i class="fa-solid fa-circle-check"></i> Subido a Drive</span>`;
    } else if (item.uploadStatus === 'error') {
      uploadStatusHtml = `<span class="text-xs font-bold text-rose-600 flex items-center gap-1"><i class="fa-solid fa-circle-xmark"></i> Error</span>`;
    }

    const esDup = Boolean(estItem && buscarActividadDuplicada(estItem.id, item.actTipo, item.fecha));
    const dupBadgeHtml = esDup
      ? `<span class="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full" title="Ya existe este tipo de documento en esta fecha para la sede #${estItem.nroEstab || ''}"><i class="fa-solid fa-triangle-exclamation"></i> Duplicado</span>`
      : '';

    const fechaValor = item.fechaDdmmaaa || formatearFechaDdmmaaa(item.fecha);
    const isActive = (item.id === fastPreviewUid);
    const estadoCls = estItem ? 'sede-ok' : 'missing-sede';
    const sedeStatusHtml = estItem && item.sedeDetectadaAuto
      ? `<span style="color:#065F46;font-weight:700;">🎯 Detectada automáticamente</span>`
      : estItem
        ? `<span style="color:#0F4C5C;font-weight:700;">✓ Sede seleccionada</span>`
        : item.organismo
          ? `<span style="color:#B45309;font-weight:700;">⚠ Elegí el establecimiento</span>`
          : `<span style="color:#B45309;font-weight:700;">⚠ Elegí organismo y establecimiento</span>`;

    html += `
      <div id="item-card-${item.id}" data-uid="${item.id}" class="bitem-card ${estadoCls} ${isActive ? 'active' : ''}">
        <!-- Cabecera compacta: archivo + metadata + badges + Ver + Quitar -->
        <div class="bitem-head">
          <div style="display:flex;align-items:center;gap:7px;min-width:0;flex:1;">
            <span style="color:${isPdf ? '#DC2626' : '#059669'};flex-shrink:0;"><i class="${iconClass}"></i></span>
            <div style="min-width:0;flex:1;">
              <div style="font-size:12.5px;font-weight:700;color:var(--text-main);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(item.originalName)}">${escapeHtml(item.originalName)}</div>
              <div style="font-size:11px;color:var(--text-muted);">${sizeKb} KB${pagMeta}${cuitMeta} · <span id="sede-status-lbl-${item.id}">${sedeStatusHtml}</span></div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0;">
            <div id="container-dup-badge-${item.id}">${dupBadgeHtml}</div>
            <div id="container-ocr-badge-${item.id}">${ocrBadgeHtml}</div>
            <div id="container-upload-status-${item.id}">${uploadStatusHtml}</div>
            <button type="button" onclick="verDocLote('${item.id}')" class="chip" style="min-height:26px;padding:2px 9px;font-size:11px;font-weight:700;color:#0F4C5C;border-color:#B8D4DC;background:#EBF3F5;cursor:pointer;" title="Previsualizar este archivo al lado">
              👁 Ver
            </button>
            <button type="button" onclick="eliminarItemLote('${item.id}')" title="Quitar este archivo de la cola" class="fast-item-del-btn" style="font-size:14px;">
              ✕
            </button>
          </div>
        </div>

        <!-- Fila 1: Organismo + Establecimiento (estrictamente vinculado al organismo) -->
        <div class="bitem-grid-2">
          <div class="bitem-field">
            <label for="select-org-${item.id}">Organismo *</label>
            <select id="select-org-${item.id}" class="input-select" onchange="cambiarOrganismoItemLote('${item.id}', this.value)">
              ${generarOpcionesOrganismosItemLote(item.organismo)}
            </select>
          </div>
          <div class="bitem-field">
            <label for="select-sede-${item.id}">Establecimiento / Sede *</label>
            <select id="select-sede-${item.id}" class="input-select" onchange="cambiarSedeItemLote('${item.id}', this.value)" ${!item.organismo ? 'disabled' : ''}>
              ${generarOpcionesSedesPorOrganismoItemLote(item.organismo, item.estId)}
            </select>
          </div>
        </div>

        <!-- Fila 2: Tipo de documento + Fecha -->
        <div class="bitem-grid-2">
          <div class="bitem-field">
            <label for="select-tipo-${item.id}">Tipo de documento *</label>
            <select id="select-tipo-${item.id}" class="input-select" onchange="cambiarTipoItemLote('${item.id}', this.value)">
              ${generarOpcionesActividades(item.actTipo)}
            </select>
          </div>
          <div class="bitem-field">
            <label for="input-fecha-${item.id}">Fecha (DD/MM/AAAA) *</label>
            <div style="position:relative;">
              <input type="text" id="input-fecha-${item.id}" class="input-text font-mono" placeholder="DD/MM/AAAA" maxlength="10" value="${fechaValor}" oninput="formatearFechaInputLote('${item.id}', this)" onblur="validarFechaInputLote('${item.id}', this)" style="padding-right:26px;">
              <span style="position:absolute;right:8px;top:50%;transform:translateY(-50%);color:#94a3b8;pointer-events:none;font-size:11px;"><i class="fa-regular fa-calendar"></i></span>
            </div>
          </div>
        </div>

        <!-- Nombre oficial codificado en Google Drive -->
        <div class="bitem-drive-bar" title="Nombre codificado oficial para Drive: ${escapeHtml(codedName)}">
          <i class="fa-solid fa-tag" style="color:var(--primary);font-size:10px;flex-shrink:0;"></i>
          <span style="color:var(--text-muted);font-family:inherit;font-size:10.5px;flex-shrink:0;">Archivo Drive:</span>
          <strong id="preview-item-${item.id}" style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(codedName)}</strong>
        </div>

        <!-- Actividades adicionales incluidas en este mismo PDF (documento consolidado) -->
        <div id="container-extras-${item.id}">
          ${renderExtrasHtmlItemLote(item)}
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

function actualizarCardItemLote(item) {
  const selectOrg = document.getElementById(`select-org-${item.id}`);
  const selectSede = document.getElementById(`select-sede-${item.id}`);
  const selectTipo = document.getElementById(`select-tipo-${item.id}`);
  const inputFecha = document.getElementById(`input-fecha-${item.id}`);
  const containerBadge = document.getElementById(`container-ocr-badge-${item.id}`);

  if (selectOrg) {
    selectOrg.innerHTML = generarOpcionesOrganismosItemLote(item.organismo);
    selectOrg.value = item.organismo || '';
  }
  if (selectSede) {
    selectSede.innerHTML = generarOpcionesSedesPorOrganismoItemLote(item.organismo, item.estId);
    selectSede.value = item.estId || '';
    selectSede.disabled = !item.organismo;
  }
  actualizarEstadoSedeCardLote(item);

  if (selectTipo && item.actTipo) {
    selectTipo.value = item.actTipo;
  }
  if (inputFecha) {
    inputFecha.value = item.fechaDdmmaaa || formatearFechaDdmmaaa(item.fecha);
  }
  if (containerBadge) {
    containerBadge.innerHTML = renderOcrBadgeHtmlLote(item);
  }

  const contExtras = document.getElementById(`container-extras-${item.id}`);
  if (contExtras) {
    contExtras.innerHTML = renderExtrasHtmlItemLote(item);
  }

  actualizarPreviewItemLote(item);
}

function formatearFechaInputLote(itemId, input) {
  let val = input.value.replace(/\D/g, '');
  if (val.length > 8) val = val.substring(0, 8);
  let formatted = '';
  if (val.length > 4) {
    formatted = `${val.substring(0, 2)}/${val.substring(2, 4)}/${val.substring(4)}`;
  } else if (val.length > 2) {
    formatted = `${val.substring(0, 2)}/${val.substring(2)}`;
  } else {
    formatted = val;
  }
  input.value = formatted;

  const item = fastBatchItems.find(it => it.id === itemId);
  if (item) {
    item.fechaDdmmaaa = formatted;
    if (formatted.length === 10) {
      item.fecha = convertirDdmmaaaAIso(formatted);
      actualizarPreviewItemLote(item);
    }
  }
}
window.formatearFechaInputLote = formatearFechaInputLote;

function validarFechaInputLote(itemId, input) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item) return;
  const val = input.value.trim();
  const iso = convertirDdmmaaaAIso(val);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    item.fecha = iso;
    item.fechaDdmmaaa = formatearFechaDdmmaaa(iso);
    input.value = item.fechaDdmmaaa;
    actualizarPreviewItemLote(item);
  } else if (val.length > 0) {
    mostrarToast('⚠️ Formato de fecha esperado: DD/MM/AAAA (ej. 15/09/2026)');
  }
}
window.validarFechaInputLote = validarFechaInputLote;

function cambiarTipoItemLote(itemId, newTipo) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item) return;
  item.actTipo = newTipo;
  if (Array.isArray(item.actividadesExtra)) {
    item.actividadesExtra = item.actividadesExtra.filter(t => t !== newTipo);
  }
  const contExtras = document.getElementById(`container-extras-${item.id}`);
  if (contExtras) contExtras.innerHTML = renderExtrasHtmlItemLote(item);
  actualizarPreviewItemLote(item);
}
window.cambiarTipoItemLote = cambiarTipoItemLote;

function cambiarFechaItemLote(itemId, newFecha) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item) return;
  item.fecha = newFecha;
  item.fechaDdmmaaa = formatearFechaDdmmaaa(newFecha);
  actualizarPreviewItemLote(item);
}
window.cambiarFechaItemLote = cambiarFechaItemLote;

function actualizarPreviewItemLote(item) {
  const estItem = obtenerSedeDeItemLote(item);
  const span = document.getElementById(`preview-item-${item.id}`);
  if (span) {
    if (!estItem) {
      span.textContent = 'Asigná Organismo y Establecimiento para generar el nombre';
      if (span.parentElement) {
        span.parentElement.title = 'Asigná Organismo y Establecimiento para generar el nombre oficial';
      }
    } else {
      const coded = generarCodigoArchivo(estItem.organismo, estItem.nroEstab, item.actTipo, item.fecha, item.detalle || 'Informe', item.ext);
      span.textContent = coded;
      if (span.parentElement) {
        span.parentElement.title = `Nombre codificado oficial para Drive: ${coded}`;
      }
    }
  }
  const dupContainer = document.getElementById(`container-dup-badge-${item.id}`);
  if (dupContainer) {
    const esDup = Boolean(estItem && buscarActividadDuplicada(estItem.id, item.actTipo, item.fecha));
    dupContainer.innerHTML = esDup
      ? `<span class="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full" title="Ya existe este tipo de documento en esta fecha para la sede #${estItem.nroEstab || ''}"><i class="fa-solid fa-triangle-exclamation"></i> Duplicado</span>`
      : '';
  }
}

function eliminarItemLote(itemId) {
  const removed = fastBatchItems.find(it => it.id === itemId);
  if (removed && removed.blobUrl) {
    try { URL.revokeObjectURL(removed.blobUrl); } catch (e) {}
  }
  fastBatchItems = fastBatchItems.filter(it => it.id !== itemId);
  if (fastPreviewUid === itemId) {
    fastPreviewUid = fastBatchItems.length > 0 ? fastBatchItems[0].id : '';
  }
  renderFastBatchList();
  renderPreviewMasivaLegajo(true);
}
window.eliminarItemLote = eliminarItemLote;

function limpiarLoteSubidaRapida() {
  if (fastBatchItems.length === 0) return;
  if (confirm('¿Deseás vaciar todos los archivos agregados a esta cola?')) {
    fastBatchItems.forEach(it => {
      if (it.blobUrl) {
        try { URL.revokeObjectURL(it.blobUrl); } catch (e) {}
      }
    });
    fastBatchItems = [];
    fastPreviewUid = '';
    fastRenderedPreviewUid = '';
    renderFastBatchList();
    renderPreviewMasivaLegajo(true);
  }
}
window.limpiarLoteSubidaRapida = limpiarLoteSubidaRapida;

async function guardarLoteSubidaRapida() {
  if (fastIsUploading) return;

  if (fastBatchItems.length === 0) {
    alert('La cola está vacía. Por favor agregá al menos un archivo para subir.');
    return;
  }

  // Validar que todos los items tengan sede destino y fecha válida
  const sedesAfectadasMap = {};
  for (let i = 0; i < fastBatchItems.length; i++) {
    const it = fastBatchItems[i];
    const estItem = obtenerSedeDeItemLote(it);
    if (!estItem) {
      alert(`El archivo "${it.originalName}" no tiene Organismo/Establecimiento asignado. Seleccionalo antes de subir.`);
      return;
    }
    let iso = it.fecha;
    if (it.fechaDdmmaaa) {
      iso = convertirDdmmaaaAIso(it.fechaDdmmaaa);
    }
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      alert(`El archivo "${it.originalName}" no tiene una fecha válida (formato requerido: DD/MM/AAAA, ej: 15/09/2026).`);
      return;
    }
    it.fecha = iso;
    it.fechaDdmmaaa = formatearFechaDdmmaaa(iso);
    if (!sedesAfectadasMap[estItem.id]) {
      sedesAfectadasMap[estItem.id] = { est: estItem, count: 0 };
    }
    sedesAfectadasMap[estItem.id].count++;
  }

  const sedesLista = Object.values(sedesAfectadasMap);
  let confirmMsg = `¿CONFIRMAR SUBIDA DE ${fastBatchItems.length} DOCUMENTO(S)?\n\n`;
  if (sedesLista.length === 1) {
    const estUnico = sedesLista[0].est;
    const nroStr = estUnico.nroEstab ? `#${String(estUnico.nroEstab).padStart(3, '0')} - ` : '';
    const esMismoAnterior = Boolean(AppState.ultimoEstabSubidoId && estUnico.id === AppState.ultimoEstabSubidoId);
    confirmMsg += `📍 Sede Destino: ${nroStr}${estUnico.nombreEstablecimiento}\n` +
      `🏢 Organismo: ${estUnico.organismo}\n` +
      `📌 Localidad: ${estUnico.localidad || 'S/D'}\n`;
    if (esMismoAnterior) {
      confirmMsg += `\n⚠️ ATENCIÓN: Es la MISMA sede donde subiste en la carga anterior.\n`;
    }
  } else {
    confirmMsg += `📍 Impactará en ${sedesLista.length} sedes distintas:\n`;
    sedesLista.forEach(s => {
      const nroStr = s.est.nroEstab ? `#${String(s.est.nroEstab).padStart(3, '0')} - ` : '';
      confirmMsg += `• ${nroStr}${s.est.nombreEstablecimiento} (${s.count} doc${s.count > 1 ? 's' : ''})\n`;
    });
  }

  confirmMsg += `\nPresioná ACEPTAR para iniciar la subida o CANCELAR para revisar.`;

  if (!window.confirm(confirmMsg)) {
    return;
  }

  // Detección previa de duplicados en la cola contra la sede REAL de cada item (incluyendo actividades vinculadas)
  const duplicadosEncontrados = [];
  fastBatchItems.forEach(it => {
    const estItem = obtenerSedeDeItemLote(it);
    if (!estItem) return;
    const tiposAVerificar = [it.actTipo].concat(Array.isArray(it.actividadesExtra) ? it.actividadesExtra.filter(t => t !== it.actTipo) : []);
    tiposAVerificar.forEach(tAct => {
      const dup = buscarActividadDuplicada(estItem.id, tAct, it.fecha);
      if (dup) {
        duplicadosEncontrados.push({ item: it, est: estItem, actTipo: tAct, dup: dup });
      }
    });
  });

  let permitirReemplazoLote = false;
  if (duplicadosEncontrados.length > 0) {
    const listaTxt = duplicadosEncontrados.map(d => {
      const nroTag = d.est && d.est.nroEstab ? `Sede #${d.est.nroEstab} - ` : '';
      return `• ${d.item.originalName} (${nroTag}${d.actTipo} - ${d.item.fechaDdmmaaa})`;
    }).join('\n');
    const confirma = confirm(`⚠️ SE DETECTARON ${duplicadosEncontrados.length} DOCUMENTO(S) REPETIDOS:\n\n${listaTxt}\n\n¿Deseás REEMPLAZAR los archivos existentes con las nuevas versiones?\n\n• Presioná 'Aceptar' para sobreescribir y actualizar los existentes.\n• Presioná 'Cancelar' para cancelar la subida y revisar los archivos.`);
    if (!confirma) {
      return;
    }
    permitirReemplazoLote = true;
  }

  const preventorGlobal = localStorage.getItem('hys_ultimo_preventor') || '';

  fastIsUploading = true;
  const btnGuardar = document.getElementById('btn-fast-guardar-lote');
  const progBox = document.getElementById('fast-upload-progress-box');
  const progBar = document.getElementById('fast-upload-progress-bar');
  const progLabel = document.getElementById('fast-upload-progress-label');
  const progPct = document.getElementById('fast-upload-progress-pct');
  const progSublabel = document.getElementById('fast-upload-progress-sublabel');

  if (btnGuardar) {
    btnGuardar.disabled = true;
    btnGuardar.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-2"></i> Subiendo lote a Drive...';
  }
  if (progBox) {
    progBox.classList.remove('hidden');
    progBox.style.display = 'block';
    progBox.classList.add('upload-box-active');
  }
  if (progBar) {
    progBar.classList.add('progress-bar-animated-stripes');
  }

  const total = fastBatchItems.length;
  let exitosos = 0;
  let ultimaSedeSubida = null;

  for (let i = 0; i < total; i++) {
    const item = fastBatchItems[i];
    const estItem = obtenerSedeDeItemLote(item);
    if (!estItem) continue;
    ultimaSedeSubida = estItem;

    if (!AppState.actividadesRegistradas[estItem.id]) {
      AppState.actividadesRegistradas[estItem.id] = [];
    }

    const pct = Math.round((i / total) * 100);

    if (progBar) progBar.style.width = `${pct}%`;
    if (progPct) progPct.textContent = `${pct}%`;
    if (progLabel) progLabel.textContent = `Subiendo documento ${i + 1} de ${total}...`;
    if (progSublabel) progSublabel.textContent = `${item.originalName} → Sede #${estItem.nroEstab || 'S/N'} (${item.actTipo})`;

    item.uploadStatus = 'uploading';
    const containerStatus = document.getElementById(`container-upload-status-${item.id}`);
    if (containerStatus) {
      containerStatus.innerHTML = `<span class="text-xs font-bold text-blue-600 flex items-center gap-1"><i class="fa-solid fa-spinner fa-spin"></i> Subiendo...</span>`;
    }

    // Asegurar base64
    if (!item.base64) {
      try {
        const b64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = e => resolve(e.target.result);
          r.onerror = reject;
          r.readAsDataURL(item.file);
        });
        const commaIdx = b64.indexOf(',');
        item.base64 = commaIdx !== -1 ? b64.substring(commaIdx + 1) : b64;
      } catch(errB64) {
        console.error('Error al leer base64:', errB64);
      }
    }

    let cleanB64 = (item.base64 || '').replace(/^data:.*base64,/, '').replace(/\s+/g, '');
    const detalleFinal = (item.detalle || '').trim() || 'Informe';
    const codedFileName = generarCodigoArchivo(estItem.organismo, estItem.nroEstab, item.actTipo, item.fecha, detalleFinal, item.ext);
    const preventorFinal = item.preventor || preventorGlobal;
    const obsFinal = item.observaciones || '';

    const payload = {
      tipoOperacion: 'upload_actividad_documento',
      tipoActividad: item.actTipo,
      fechaActividad: item.fecha,
      estadoActividad: 'Completado',
      detalle: detalleFinal,
      preventor: preventorFinal,
      observaciones: obsFinal,
      permitirReemplazo: permitirReemplazoLote,
      fileBase64: cleanB64,
      originalFileName: item.originalName,
      mimeType: item.type,
      establecimiento: {
        id: estItem.id,
        organismo: estItem.organismo,
        razonSocial: estItem.razonSocial || estItem.organismo,
        nombreEstablecimiento: estItem.nombreEstablecimiento,
        domicilio: estItem.domicilio,
        localidad: estItem.localidad,
        nroEstab: estItem.nroEstab,
        cuit: estItem.cuit
      }
    };

    let driveUrl = '';
    let driveFileId = '';
    let monthFolderUrl = '';
    let monthFolderId = '';
    let monthKey = '';
    let monthLabel = '';
    let registroId = 'ACT_' + Date.now() + '_' + i;

    try {
      const webhookUrl = getWebhookUrl();
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });

      const result = await response.json();
      if (result && result.status === 'success') {
        driveUrl = result.fileUrl || '';
        driveFileId = result.fileId || '';
        registroId = result.registroId || registroId;
        monthFolderUrl = result.monthFolderUrl || '';
        monthFolderId = result.monthFolderId || '';
        monthKey = result.monthKey || '';
        monthLabel = result.monthLabel || '';

        if (monthFolderUrl && monthKey) {
          AppState.carpetasMensuales[monthKey] = {
            key: monthKey,
            label: monthLabel || monthKey,
            url: monthFolderUrl,
            id: monthFolderId
          };
          if (result.parentMensualUrl) {
            AppState.parentMensualUrl = result.parentMensualUrl;
          }
          guardarCarpetasMensualesLocal();
        }
        if (result && result.estabFolderUrl) {
          AppState.carpetasEstablecimientos[estItem.id] = {
            url: result.estabFolderUrl,
            id: result.estabFolderId || '',
            folderName: obtenerNombreCarpetaEstablecimiento(estItem),
            orgFolderUrl: result.orgFolderUrl || '',
            orgFolderName: estItem.organismo
          };
          guardarCarpetasEstablecimientosLocal();
          if (AppState.establecimientoSeleccionado && AppState.establecimientoSeleccionado.id === estItem.id) {
            actualizarEnlacesCarpetaLateral(estItem);
          }
        }
      } else {
        console.warn('Aviso servidor Google Apps Script en lote:', result);
      }
    } catch(errNet) {
      console.warn('Error de red al subir item de lote a Drive:', errNet);
    }

    item.uploadStatus = 'success';
    exitosos++;
    if (containerStatus) {
      containerStatus.innerHTML = `<span class="text-xs font-bold text-emerald-600 flex items-center gap-1"><i class="fa-solid fa-circle-check"></i> Subido a Drive</span>`;
    }

    const mInfo = parsearAnioMesCliente(item.fecha);
    const mFUrl = monthFolderUrl || (AppState.carpetasMensuales[mInfo.key] ? AppState.carpetasMensuales[mInfo.key].url : '');

    const nuevoRegistro = {
      id: registroId,
      tipoActividad: item.actTipo,
      fechaActividad: item.fecha,
      estadoActividad: 'Completado',
      detalle: detalleFinal,
      preventor: preventorFinal,
      observaciones: obsFinal,
      fileName: codedFileName,
      fileUrl: driveUrl,
      fileId: driveFileId,
      monthFolderUrl: mFUrl,
      monthKey: monthKey || mInfo.key,
      monthLabel: monthLabel || mInfo.label,
      timestamp: new Date().toISOString()
    };

    if (permitirReemplazoLote) {
      const idx = AppState.actividadesRegistradas[estItem.id].findIndex(a => {
        const aTipo = normalizarTipoActividad(a.tipoActividad);
        const iTipo = normalizarTipoActividad(item.actTipo);
        const aFecha = a.fechaActividad ? a.fechaActividad.split('T')[0] : '';
        const iFecha = item.fecha ? item.fecha.split('T')[0] : '';
        return aTipo === iTipo && aFecha === iFecha;
      });
      if (idx >= 0) {
        AppState.actividadesRegistradas[estItem.id][idx] = nuevoRegistro;
      } else {
        AppState.actividadesRegistradas[estItem.id].push(nuevoRegistro);
      }
    } else {
      AppState.actividadesRegistradas[estItem.id].push(nuevoRegistro);
    }

    // Registrar actividades adicionales incluidas en el mismo PDF consolidado (SIN duplicar archivo en Drive, con observación clara)
    const extrasLimpios = Array.isArray(item.actividadesExtra)
      ? item.actividadesExtra.filter(t => t && t !== item.actTipo && CATALOGO_ACTIVIDADES[t])
      : [];
    if (extrasLimpios.length > 0) {
      const catPrincipalNom = (CATALOGO_ACTIVIDADES[item.actTipo] && CATALOGO_ACTIVIDADES[item.actTipo].nombre) || item.actTipo;
      const obsConsolidado = `Incluido en documento consolidado: ${codedFileName} (ver ${catPrincipalNom}).`;
      const detalleConsolidado = `En doc. consolidado (${catPrincipalNom})`;

      for (let eIdx = 0; eIdx < extrasLimpios.length; eIdx++) {
        const extraTipo = extrasLimpios[eIdx];
        const extraPayload = {
          tipoOperacion: 'upload_actividad_documento',
          tipoActividad: extraTipo,
          fechaActividad: item.fecha,
          estadoActividad: 'Completado',
          detalle: detalleConsolidado,
          preventor: preventorFinal,
          observaciones: obsConsolidado,
          permitirReemplazo: permitirReemplazoLote,
          fileBase64: '',
          originalFileName: '',
          mimeType: '',
          establecimiento: {
            id: estItem.id,
            organismo: estItem.organismo,
            razonSocial: estItem.razonSocial || estItem.organismo,
            nombreEstablecimiento: estItem.nombreEstablecimiento,
            domicilio: estItem.domicilio,
            localidad: estItem.localidad,
            nroEstab: estItem.nroEstab,
            cuit: estItem.cuit
          }
        };

        let extraRegId = 'ACT_' + Date.now() + '_' + i + '_EX' + eIdx;
        try {
          const webhookUrl = getWebhookUrl();
          const respEx = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(extraPayload)
          });
          const resEx = await respEx.json();
          if (resEx && resEx.status === 'success' && resEx.registroId) {
            extraRegId = resEx.registroId;
          }
        } catch (errEx) {
          console.warn('Aviso al registrar actividad vinculada en lote:', extraTipo, errEx);
        }

        const regExtra = {
          id: extraRegId,
          tipoActividad: extraTipo,
          fechaActividad: item.fecha,
          estadoActividad: 'Completado',
          detalle: detalleConsolidado,
          preventor: preventorFinal,
          observaciones: obsConsolidado,
          fileName: '',
          fileUrl: '',
          fileId: '',
          monthFolderUrl: mFUrl,
          monthKey: monthKey || mInfo.key,
          monthLabel: monthLabel || mInfo.label,
          timestamp: new Date().toISOString()
        };

        if (permitirReemplazoLote) {
          const idxEx = AppState.actividadesRegistradas[estItem.id].findIndex(a => {
            const aTipo = normalizarTipoActividad(a.tipoActividad);
            const iTipo = normalizarTipoActividad(extraTipo);
            const aFecha = a.fechaActividad ? a.fechaActividad.split('T')[0] : '';
            const iFecha = item.fecha ? item.fecha.split('T')[0] : '';
            return aTipo === iTipo && aFecha === iFecha;
          });
          if (idxEx >= 0) {
            AppState.actividadesRegistradas[estItem.id][idxEx] = regExtra;
          } else {
            AppState.actividadesRegistradas[estItem.id].push(regExtra);
          }
        } else {
          AppState.actividadesRegistradas[estItem.id].push(regExtra);
        }
      }
    }
  }

  // Finalizar progreso
  if (progBar) progBar.style.width = '100%';
  if (progPct) progPct.textContent = '100%';
  if (progLabel) progLabel.textContent = `¡Bloque completado! (${exitosos} de ${total} subidos)`;
  if (progSublabel) progSublabel.textContent = 'Todos los documentos fueron registrados y codificados en Google Drive.';

  // Guardar en almacenamiento local
  guardarLegajoLocal();

  // Actualizar todas las vistas
  renderMatrizAnual();
  renderListaEstablecimientos();
  actualizarKPIsPlanMaqueta();
  if (AppState.establecimientoSeleccionado && sedesAfectadasMap[AppState.establecimientoSeleccionado.id]) {
    renderFichaEstablecimiento(AppState.establecimientoSeleccionado);
    renderPanelActividades(AppState.establecimientoSeleccionado);
  }
  renderRepositorioGlobal(true);
  renderDashboard();

  fastIsUploading = false;
  if (progBar) progBar.classList.remove('progress-bar-animated-stripes');
  if (progBox) progBox.classList.remove('upload-box-active');
  if (btnGuardar) {
    btnGuardar.disabled = false;
    btnGuardar.innerHTML = '<i class="fa-solid fa-cloud-arrow-up mr-2"></i> Guardar y Subir Bloque';
  }

  // Registrar último establecimiento subido para alertas preventivas
  if (ultimaSedeSubida) {
    AppState.ultimoEstabSubidoId = ultimaSedeSubida.id;
    try {
      localStorage.setItem('hys_ultimo_estab_subido', ultimaSedeSubida.id);
    } catch (e) {}
  }

  const resumenToast = sedesLista.length === 1
    ? `la sede ${sedesLista[0].est.nroEstab ? '#' + sedesLista[0].est.nroEstab : ''}`
    : `${sedesLista.length} sedes`;
  mostrarToast(`🎉 ¡Bloque de ${exitosos} documento(s) subido con éxito a ${resumenToast}!`);

  setTimeout(() => {
    fastBatchItems.forEach(it => {
      if (it.blobUrl) {
        try { URL.revokeObjectURL(it.blobUrl); } catch (e) {}
      }
    });
    fastBatchItems = [];
    fastPreviewUid = '';
    fastRenderedPreviewUid = '';
    if (progBox) progBox.classList.add('hidden');
    cerrarModal('modal-subida-rapida-general');
  }, 1600);
}
window.guardarLoteSubidaRapida = guardarLoteSubidaRapida;
window.guardarSubidaRapidaYSubir = guardarLoteSubidaRapida; // alias de compatibilidad

window.limpiarLoteFast = limpiarLoteSubidaRapida;

window.confirmarLoteFast = guardarLoteSubidaRapida;

// =========================================================================
// PREVISUALIZADOR Y VISOR AMPLIADO DE DOCUMENTOS (IGUAL A IAPSER GERENCIADAS)
// =========================================================================
let VISOR_LEGAJO_ESTADO = {
  abierto: false,
  file: null,
  fileName: '',
  mimeType: '',
  isPdf: false,
  pdfDoc: null,
  pageNum: 1,
  numPages: 1,
  zoom: 1.0,
  imageUrl: null,
  blobUrl: null
};

function esArchivoPdfLegajo(file) {
  if (!file) return false;
  const ext = (file.name && file.name.includes('.')) ? file.name.split('.').pop().toLowerCase() : '';
  return file.type === 'application/pdf' || ext === 'pdf';
}

async function generarPreviewArchivoLegajo(file, pdfDocCached = null) {
  if (!file) return null;
  const isPdf = esArchivoPdfLegajo(file);
  if (!isPdf) {
    if (file.type && file.type.startsWith('image/')) {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = e => resolve(e.target.result);
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      return { isPdf: false, previewUrl: dataUrl, numPages: 1 };
    }
    return { isPdf: false, previewUrl: null, numPages: 1 };
  }

  if (!window.pdfjsLib) {
    return { isPdf: true, previewUrl: null, numPages: 1 };
  }
  try {
    const pdf = pdfDocCached || await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const numPages = pdf.numPages || 1;
    const page1 = await pdf.getPage(1);
    const viewport = page1.getViewport({ scale: 0.6 });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page1.render({ canvasContext: ctx, viewport: viewport }).promise;
    return { isPdf: true, previewUrl: canvas.toDataURL('image/png'), numPages: numPages };
  } catch (err) {
    console.warn('No se pudo generar miniatura PDF:', err);
    return { isPdf: true, previewUrl: null, numPages: 1 };
  }
}

function abrirVisorDesdeLote(itemId) {
  const item = fastBatchItems.find(it => it.id === itemId);
  if (!item || !item.file) return;
  abrirVisorDocumento({
    file: item.file,
    fileName: item.originalName,
    mimeType: item.type,
    previewUrl: item.previewUrl
  });
}
window.abrirVisorDesdeLote = abrirVisorDesdeLote;

function abrirVisorDesdeModalIndividual() {
  const file = window._archivoIndividualFile || (archivoSeleccionadoMeta && archivoSeleccionadoMeta.file);
  if (!file) return;
  abrirVisorDocumento({
    file: file,
    fileName: file.name,
    mimeType: file.type,
    previewUrl: window._archivoIndividualPreviewUrl || (archivoSeleccionadoMeta && archivoSeleccionadoMeta.previewUrl)
  });
}
window.abrirVisorDesdeModalIndividual = abrirVisorDesdeModalIndividual;

async function abrirVisorDocumento(opts) {
  if (!opts || !opts.file) return;
  if (VISOR_LEGAJO_ESTADO.blobUrl) {
    try { URL.revokeObjectURL(VISOR_LEGAJO_ESTADO.blobUrl); } catch (e) {}
  }

  const file = opts.file;
  const isPdf = esArchivoPdfLegajo(file);
  const blobUrl = URL.createObjectURL(file);

  VISOR_LEGAJO_ESTADO = {
    abierto: true,
    file: file,
    fileName: opts.fileName || file.name,
    mimeType: opts.mimeType || file.type || (isPdf ? 'application/pdf' : 'image/jpeg'),
    isPdf: isPdf,
    pdfDoc: null,
    pageNum: 1,
    numPages: 1,
    zoom: 1.0,
    imageUrl: !isPdf ? (opts.previewUrl || blobUrl) : null,
    blobUrl: blobUrl
  };

  const modal = document.getElementById('modalVisorDocumento');
  if (!modal) return;
  modal.classList.remove('hidden');
  modal.style.display = 'flex';

  const tituloEl = document.getElementById('visorTituloArchivo');
  const iconoEl = document.getElementById('visorIconoTipo');
  const zoomEl = document.getElementById('lblVisorZoom');
  const subEl = document.getElementById('visorSubtituloArchivo');
  const errEl = document.getElementById('visorMensajeError');
  const canvasPdf = document.getElementById('visorPdfCanvas');
  const imgEl = document.getElementById('visorImgElement');
  const pagControls = document.getElementById('visorControlesPaginacion');

  if (tituloEl) tituloEl.textContent = VISOR_LEGAJO_ESTADO.fileName;
  if (iconoEl) iconoEl.textContent = isPdf ? '📄' : '🖼️';
  if (zoomEl) zoomEl.textContent = '100%';
  if (errEl) errEl.style.display = 'none';

  if (isPdf && window.pdfjsLib) {
    if (imgEl) imgEl.style.display = 'none';
    if (canvasPdf) canvasPdf.style.display = 'block';
    if (pagControls) pagControls.style.display = 'flex';
    try {
      const ab = await file.arrayBuffer();
      VISOR_LEGAJO_ESTADO.pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
      VISOR_LEGAJO_ESTADO.numPages = VISOR_LEGAJO_ESTADO.pdfDoc.numPages || 1;
      if (subEl) {
        subEl.textContent = (file.size / 1024).toFixed(1) + ' KB · Documento PDF (' + VISOR_LEGAJO_ESTADO.numPages + (VISOR_LEGAJO_ESTADO.numPages === 1 ? ' página' : ' páginas') + ')';
      }
      await renderizarPaginaPdfVisor(1);
    } catch (err) {
      console.error('Error abriendo PDF en visor:', err);
      if (canvasPdf) canvasPdf.style.display = 'none';
      if (pagControls) pagControls.style.display = 'none';
      if (errEl) {
        errEl.textContent = 'No se pudo renderizar el PDF en el visor. Podés intentar abrirlo en una nueva pestaña.';
        errEl.style.display = 'block';
      }
    }
  } else if (isPdf) {
    window.open(blobUrl, '_blank', 'noopener');
    cerrarVisorDocumento();
  } else {
    if (canvasPdf) canvasPdf.style.display = 'none';
    if (pagControls) pagControls.style.display = 'none';
    if (imgEl) {
      imgEl.src = VISOR_LEGAJO_ESTADO.imageUrl;
      imgEl.style.display = 'block';
      imgEl.style.transform = 'scale(1)';
    }
    if (subEl) subEl.textContent = (file.size / 1024).toFixed(1) + ' KB · Imagen';
  }
}
window.abrirVisorDocumento = abrirVisorDocumento;

async function renderizarPaginaPdfVisor(numPag) {
  if (!VISOR_LEGAJO_ESTADO.pdfDoc) return;
  const pageNumber = Math.max(1, Math.min(numPag, VISOR_LEGAJO_ESTADO.numPages));
  VISOR_LEGAJO_ESTADO.pageNum = pageNumber;

  const page = await VISOR_LEGAJO_ESTADO.pdfDoc.getPage(pageNumber);
  const baseScale = 1.35 * VISOR_LEGAJO_ESTADO.zoom;
  const viewport = page.getViewport({ scale: baseScale });
  const canvas = document.getElementById('visorPdfCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: ctx, viewport: viewport }).promise;

  const lblPag = document.getElementById('lblVisorPagina');
  if (lblPag) lblPag.textContent = 'Página ' + pageNumber + ' de ' + VISOR_LEGAJO_ESTADO.numPages;
  const btnPrev = document.getElementById('btnVisorPagAnt');
  const btnNext = document.getElementById('btnVisorPagSig');
  if (btnPrev) btnPrev.disabled = (pageNumber <= 1);
  if (btnNext) btnNext.disabled = (pageNumber >= VISOR_LEGAJO_ESTADO.numPages);
}

function cambiarPaginaVisor(delta) {
  if (!VISOR_LEGAJO_ESTADO.abierto || !VISOR_LEGAJO_ESTADO.isPdf) return;
  const target = VISOR_LEGAJO_ESTADO.pageNum + delta;
  if (target >= 1 && target <= VISOR_LEGAJO_ESTADO.numPages) {
    renderizarPaginaPdfVisor(target);
  }
}
window.cambiarPaginaVisor = cambiarPaginaVisor;

function cambiarZoomVisor(delta) {
  if (!VISOR_LEGAJO_ESTADO.abierto) return;
  const nuevoZoom = Math.max(0.5, Math.min(3.0, Math.round((VISOR_LEGAJO_ESTADO.zoom + delta) * 100) / 100));
  VISOR_LEGAJO_ESTADO.zoom = nuevoZoom;
  const zoomEl = document.getElementById('lblVisorZoom');
  if (zoomEl) zoomEl.textContent = Math.round(nuevoZoom * 100) + '%';

  if (VISOR_LEGAJO_ESTADO.isPdf) {
    renderizarPaginaPdfVisor(VISOR_LEGAJO_ESTADO.pageNum);
  } else {
    const imgEl = document.getElementById('visorImgElement');
    if (imgEl) imgEl.style.transform = 'scale(' + nuevoZoom + ')';
  }
}
window.cambiarZoomVisor = cambiarZoomVisor;

function resetZoomVisor() {
  if (!VISOR_LEGAJO_ESTADO.abierto) return;
  VISOR_LEGAJO_ESTADO.zoom = 1.0;
  const zoomEl = document.getElementById('lblVisorZoom');
  if (zoomEl) zoomEl.textContent = '100%';
  if (VISOR_LEGAJO_ESTADO.isPdf) {
    renderizarPaginaPdfVisor(VISOR_LEGAJO_ESTADO.pageNum);
  } else {
    const imgEl = document.getElementById('visorImgElement');
    if (imgEl) imgEl.style.transform = 'scale(1)';
  }
}
window.resetZoomVisor = resetZoomVisor;

function abrirVisorEnNuevaPestana() {
  if (!VISOR_LEGAJO_ESTADO.blobUrl) return;
  window.open(VISOR_LEGAJO_ESTADO.blobUrl, '_blank', 'noopener');
}
window.abrirVisorEnNuevaPestana = abrirVisorEnNuevaPestana;

function cerrarVisorDocumento() {
  const modal = document.getElementById('modalVisorDocumento');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.add('hidden');
  }
  VISOR_LEGAJO_ESTADO.abierto = false;
}
window.cerrarVisorDocumento = cerrarVisorDocumento;

document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape' && VISOR_LEGAJO_ESTADO.abierto) {
    cerrarVisorDocumento();
  }
});

// ==================== SINCRONIZACIÓN CON GOOGLE SHEETS ====================

function mapearFilaActividad(row) {
  if (!row) return null;
  const rawDate = row['Fecha Actividad'] ? String(row['Fecha Actividad']).split('T')[0].split(' ')[0].trim() : '';
  const fAct = convertirDdmmaaaAIso(rawDate) || rawDate;
  const mInfo = parsearAnioMesCliente(fAct);
  const mUrl = row['URL Carpeta Mensual'] || (AppState.carpetasMensuales[mInfo.key] ? AppState.carpetasMensuales[mInfo.key].url : '');
  if (mUrl && mInfo.key && mInfo.anio && mInfo.mes) {
    const ahora = new Date();
    const maxPeriodoNum = (ahora.getFullYear() * 100) + (ahora.getMonth() + 1);
    const pNum = (mInfo.anio * 100) + mInfo.mes;
    if (pNum <= maxPeriodoNum && mInfo.anio >= 2020) {
      AppState.carpetasMensuales[mInfo.key] = {
        key: mInfo.key,
        label: mInfo.label,
        url: mUrl,
        id: ''
      };
    }
  }
  return {
    id: row['ID Registro'] || ('ACT_' + Math.random().toString(36).substring(2, 9)),
    tipoActividad: normalizarActividadDesdeSheet(row['Tipo Actividad']),
    fechaActividad: fAct,
    estadoActividad: row['Estado'] || 'Completado',
    detalle: row['Detalle / Puesto / Tema'] || '',
    fileName: row['Nombre Archivo'] || '',
    fileUrl: row['URL Google Drive'] || '',
    fileId: row['ID Drive'] || '',
    preventor: row['Preventor Responsable'] || '',
    observaciones: row['Observaciones'] || '',
    monthFolderUrl: mUrl,
    monthKey: mInfo.key,
    monthLabel: mInfo.label
  };
}

function encontrarEstablecimiento(nro, nom, org) {
  const allEsts = Object.values(AppState.establecimientos || {});
  const sNro = nro ? String(nro).trim().toLowerCase() : '';
  const sNom = nom ? String(nom).trim().toLowerCase() : '';
  const sOrg = org ? String(org).trim().toLowerCase() : '';

  // 1. Si se proveyó organismo, restringir estrictamente a dicho organismo
  if (sOrg) {
    const orgPool = allEsts.filter(e => sonOrganismosCoincidentes(e.organismo || e.razonSocial || '', sOrg));
    if (orgPool.length === 0) {
      // El organismo no forma parte de las sedes administradas (p. ej. CGE u organismo externo)
      return null;
    }

    // Coincidencia por N° dentro del organismo
    if (sNro) {
      const foundByNro = orgPool.find(e => e.nroEstab && String(e.nroEstab).trim().toLowerCase() === sNro);
      if (foundByNro) return foundByNro;
    }

    // Coincidencia por nombre dentro del organismo
    if (sNom) {
      const foundByNom = orgPool.find(e => {
        const eNom = String(e.nombreEstablecimiento || '').trim().toLowerCase();
        return eNom === sNom || (sNom.length > 5 && (eNom.includes(sNom) || sNom.includes(eNom)));
      });
      if (foundByNom) return foundByNom;
    }

    // Coincidencia por domicilio dentro del organismo
    if (sNom) {
      const foundByDom = orgPool.find(e => {
        const eDom = String(e.domicilio || '').trim().toLowerCase();
        return eDom && (eDom === sNom || (sNom.length > 5 && (eDom.includes(sNom) || sNom.includes(eDom))));
      });
      if (foundByDom) return foundByDom;
    }

    return null;
  }

  // 2. Si NO se proveyó organismo, NUNCA buscar solo por N° de establecimiento porque se repite en cada organismo
  if (sNom && sNom.length >= 6) {
    const foundByNom = allEsts.find(e => {
      const eNom = String(e.nombreEstablecimiento || '').trim().toLowerCase();
      return eNom === sNom;
    });
    if (foundByNom) return foundByNom;
  }

  return null;
}

async function sincronizarConSheets(forceGlobal = false) {
  const est = AppState.establecimientoSeleccionado;
  AppState.estaSincronizando = true;

  // Actualizar spinners visuales en todos los botones de sincronización
  const allSyncBtns = document.querySelectorAll('.btn-sync-action, #btn-sync-repo-global, #btn-sync-ficha');
  allSyncBtns.forEach(btn => {
    btn.disabled = true;
    const icon = btn.querySelector('i');
    if (icon) icon.classList.add('fa-spin');
  });

  if (est) {
    renderFichaEstablecimiento(est);
  }

  try {
    if (!forceGlobal) {
      mostrarToast('⏳ Sincronizando con Google Sheets y Google Drive...');
    }

    // Si forceGlobal es true o estamos en Matriz, Repositorio o Dashboard, sincronizamos TODOS los legajos
    const isGlobal = (forceGlobal === true) || (AppState.moduloActivo === 'matriz') || (AppState.moduloActivo === 'repositorio') || (AppState.moduloActivo === 'dashboard') || !est;
    const url = isGlobal 
      ? `${getWebhookUrl()}?action=get_todos_legajos`
      : `${getWebhookUrl()}?action=get_legajo_establecimiento&nroEstab=${encodeURIComponent(est.nroEstab || '')}&nombreEstab=${encodeURIComponent(est.nombreEstablecimiento)}&organismo=${encodeURIComponent(est.organismo)}`;

    const res = await fetch(url);
    const json = await res.json();

    // 1. Verificación si la versión desplegada en Google Apps Script está desactualizada
    if (json && json.status === 'success' && !Array.isArray(json.actividades) && json.establecimientos) {
      mostrarModalVersionDesactualizada();
      return;
    }

    // 2. Si recibimos actividades válidas
    if (json && json.status === 'success' && Array.isArray(json.actividades)) {
      if (json.actividades.length > 0) {
        if (isGlobal) {
          let totalMapped = 0;
          const freshMap = {};
          json.actividades.forEach(row => {
            const mappedItem = mapearFilaActividad(row);
            if (!mappedItem) return;

            const targetEst = encontrarEstablecimiento(
              row['N° Estab'] || row['Nro Estab'],
              row['Nombre Establecimiento'],
              row['Organismo']
            );
            if (!targetEst) {
              // Si no pertenece al universo de sedes gestionadas (p. ej. CGE u organismo externo), ignorar
              return;
            }

            totalMapped++;
            const estKey = targetEst.id;

            mappedItem.estId = estKey;
            mappedItem.establecimiento = targetEst;
            mappedItem.nroEstab = targetEst.nroEstab || '';
            mappedItem.nombreEstablecimiento = targetEst.nombreEstablecimiento || '';
            mappedItem.organismo = targetEst.organismo || '';
            mappedItem.localidad = targetEst.localidad || '';

            if (!freshMap[estKey]) {
              freshMap[estKey] = [];
            }
            freshMap[estKey].push(mappedItem);
          });

          // Conservar actividades subidas localmente que aún no hayan impactado en Sheets (ACT_LOCAL_)
          Object.entries(AppState.actividadesRegistradas || {}).forEach(([k, list]) => {
            if (Array.isArray(list)) {
              list.forEach(localAct => {
                if (localAct && String(localAct.id || '').startsWith('ACT_LOCAL_')) {
                  if (!freshMap[k]) freshMap[k] = [];
                  freshMap[k].push(localAct);
                }
              });
            }
          });

          AppState.actividadesRegistradas = freshMap;

          guardarCarpetasMensualesLocal();
          guardarLegajoLocal();
          if (AppState.establecimientoSeleccionado) {
            renderFichaEstablecimiento(AppState.establecimientoSeleccionado);
            renderPanelActividades(AppState.establecimientoSeleccionado);
          }
          actualizarSelectorMesesSedes();
          actualizarSelectorMesesMatriz();
          renderRepositorioGlobal(true);
          renderMatrizAnual();
          renderDashboard();
          mostrarToast(`✅ Sincronizados ${totalMapped} registros globales desde Google Sheets.`);
        } else {
          const mapped = json.actividades.map(mapearFilaActividad).filter(Boolean);
          guardarCarpetasMensualesLocal();
          AppState.actividadesRegistradas[est.id] = mapped;
          guardarLegajoLocal();
          renderRepositorioGlobal(true);
          renderPanelActividades(est);
          actualizarSelectorMesesMatriz();
          renderMatrizAnual();
          mostrarToast(`✅ Sincronizados ${mapped.length} registros para ${est.nombreEstablecimiento}.`);
        }
      } else {
        mostrarToast(isGlobal 
          ? 'No se encontraron registros en Google Sheets (Hoja Legajo vacía).' 
          : 'No se encontraron registros previos en Google Sheets para esta sede.');
      }
    } else {
      mostrarToast('⚠️ Respuesta inesperada de Google Sheets. Verificá la configuración del Webhook.');
    }

    // 3. Procesar superficies de establecimientos si vienen en la respuesta
    if (json && json.superficies && typeof json.superficies === 'object') {
      AppState.superficies = json.superficies;
      try {
        localStorage.setItem(STORAGE_KEYS.SUPERFICIES_DB, JSON.stringify(json.superficies));
      } catch (e) {}

      Object.keys(AppState.establecimientos).forEach(id => {
        const itemEst = AppState.establecimientos[id];
        const supData = json.superficies[id] || (itemEst.nroEstab ? json.superficies[itemEst.nroEstab] : null);
        if (supData && supData.superficie) {
          itemEst.superficie = supData.superficie;
          itemEst.requiereMediciones = (Number(itemEst.superficie) >= 1000);
        }
      });
      renderMatrizAnual();
    }

    if (json && json.sheetSuperficiesUrl) {
      AppState.sheetSuperficiesUrl = json.sheetSuperficiesUrl;
      try {
        localStorage.setItem(STORAGE_KEYS.SHEET_SUPERFICIES_URL, json.sheetSuperficiesUrl);
      } catch (e) {}
      const btnLink = document.getElementById('btn-link-sheet-kpi');
      if (btnLink) btnLink.href = json.sheetSuperficiesUrl;
      const btnTableroLink = document.getElementById('tablero-btn-abrir-sheet');
      if (btnTableroLink) btnTableroLink.href = json.sheetSuperficiesUrl;
    }

    // Sincronizar también carpetas mensuales desde Drive
    try {
      await consultarCarpetasMensualesDrive();
    } catch(e) {}

  } catch (err) {
    console.warn('Error sincronizando con Sheets:', err);
    mostrarToast('❌ No se pudo conectar con Google Sheets: ' + err.message);
  } finally {
    AppState.estaSincronizando = false;
    allSyncBtns.forEach(btn => {
      btn.disabled = false;
      const icon = btn.querySelector('i');
      if (icon) icon.classList.remove('fa-spin');
    });
    if (est) {
      renderFichaEstablecimiento(est);
      renderPanelActividades(est);
    }
    actualizarSelectorMesesSedes();
    actualizarKPIsPlanMaqueta();
    renderListaEstablecimientos();
  }
}

function mostrarModalVersionDesactualizada() {
  const modal = document.getElementById('modal-desactualizado-apps-script');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  } else {
    alert(
      '⚠️ ATENCIÓN: El Webhook de Google Apps Script necesita actualizarse.\n\n' +
      'La URL actual respondió correctamente, pero está ejecutando una versión previa que todavía no incluye la función de sincronización de legajos y carpetas Drive.\n\n' +
      'Pasos para solucionarlo en 1 minuto:\n' +
      '1. Abrí tu proyecto en Google Apps Script (script.google.com)\n' +
      '2. Copiá y pegá el código completo del archivo "codigo_google_apps_script.js"\n' +
      '3. Hacé clic en "Implementar" > "Administrar implementaciones"\n' +
      '4. Hacé clic en el lápiz (Editar), elegí "Versión: Nueva versión" y pulsá "Implementar".'
    );
  }
}

function cerrarModalVersionDesactualizada() {
  const modal = document.getElementById('modal-desactualizado-apps-script');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

function normalizarActividadDesdeSheet(str) {
  if (!str) return '';
  const s = String(str).toLowerCase().trim();

  // 1. RAR (Evaluar antes de RGRL)
  if (s === 'rar' || s === 'confeccion_rar' || /\b(?:confeccion_)?rar\b/i.test(s) || s.includes('agentes de riesgo') || s.includes('expuestos') || s.includes('relevamiento de agentes')) {
    return 'confeccion_rar';
  }
  // 2. RGRL
  if (s === 'rgrl' || s === 'confeccion_rgrl' || /\b(?:confeccion_)?rgrl\b/i.test(s) || s.includes('relevamiento general')) {
    return 'confeccion_rgrl';
  }
  // 3. Iluminación (evaluar antes de informe técnico para que "Informe de Iluminación" sea reconocido como Iluminación)
  if (s === 'medicion_iluminacion' || s === 'ilum' || s.includes('iluminaci') || s.includes('iluminac') || s.includes('lux') || s.includes('84/12')) {
    return 'medicion_iluminacion';
  }
  // 4. Ruido
  if (s === 'medicion_ruido' || s === 'ruido' || s.includes('ruido') || s.includes('sonoro') || s.includes('85/12') || s.includes('decibel')) {
    return 'medicion_ruido';
  }
  // 5. Puesta a Tierra (PAT)
  if (s === 'medicion_pat' || s === 'pat' || s.includes('puesta a tierra') || s.includes('telurimetr') || s.includes('telurímetr') || s.includes('900/15') || /\bpat\b/i.test(s)) {
    return 'medicion_pat';
  }
  // 6. Agua (Análisis / Muestra)
  if (s === 'muestra_agua' || s === 'agua_toma') return 'muestra_agua';
  if (s === 'analisis_agua' || s === 'agua_protocolo') return 'analisis_agua';
  if (s.includes('agua') || s.includes('bacteriolog') || s.includes('bromatolog')) {
    if (s.includes('toma') || s.includes('muestra') || s.includes('muestreo') || s.includes('remito')) return 'muestra_agua';
    return 'analisis_agua';
  }
  // 7. Ergonomía
  if (s === 'res_886' || s.includes('ergonom') || s.includes('886')) {
    return 'res_886';
  }
  // 8. Capacitaciones
  if (s.includes('capacita')) {
    return 'capacitaciones';
  }
  // 9. Carga de Fuego
  if (s.includes('fuego') || s.includes('extintor')) {
    return 'carga_fuego';
  }
  // 10. Simulacro
  if (s.includes('simulacro') || s.includes('evacuacion')) {
    return 'simulacro';
  }
  // 11. Constancia de Visita (CV)
  if (s.includes('constancia') || s === 'cv' || s.startsWith('cv_') || s.startsWith('cv ') || (s.includes('visita') && !s.includes('informe') && !s.includes('fotogr'))) {
    return 'constancia_visita';
  }
  // 12. Informe Fotográfico / Técnico (solo cuando no coincide con una medición técnica específica)
  if (s.includes('informe') || s.includes('fotograf') || s.includes('fotogr') || s === 'inf' || s.startsWith('informe_') || s.startsWith('informe ')) {
    return 'informe_tecnico';
  }
  for (const [key, val] of Object.entries(CATALOGO_ACTIVIDADES)) {
    if (s.includes(key) || s.includes(val.codigo.toLowerCase()) || s.includes(val.nombre.toLowerCase())) {
      return key;
    }
  }
  return str;
}

// ==================== ENLACE DIRECTO CON CHECKLIST RGRL ====================

function abrirChecklistRGRL(estId) {
  localStorage.setItem(STORAGE_KEYS.CURRENT_EST_ID, estId);
  window.open(`index.html?estId=${encodeURIComponent(estId)}`, '_blank');
}

// ==================== ACTIVIDADES PERSONALIZADAS ====================

function abrirModalNuevaActividadPersonalizada() {
  const modal = document.getElementById('modal-nueva-actividad-custom');
  if (modal) modal.classList.remove('hidden');
}

function guardarNuevaActividadPersonalizada() {
  const nombre = document.getElementById('custom-act-nombre').value.trim();
  const subtitulo = document.getElementById('custom-act-subtitulo').value.trim();

  if (!nombre) {
    alert('Por favor ingresa un nombre para la actividad.');
    return;
  }

  const id = 'custom_' + sanitizeText(nombre).toLowerCase();
  AppState.customActivities.push({
    id: id,
    nombre: nombre,
    subtitulo: subtitulo || 'Actividad adicional según necesidad'
  });

  try {
    localStorage.setItem(STORAGE_KEYS.CUSTOM_ACTIVITIES, JSON.stringify(AppState.customActivities));
  } catch(e) {}

  cerrarModal('modal-nueva-actividad-custom');
  if (AppState.establecimientoSeleccionado) {
    renderPanelActividades(AppState.establecimientoSeleccionado);
  }
  mostrarToast(`Actividad "${nombre}" agregada al catálogo.`);
}

// ==================== TABLERO GENERAL DE MÉTRICAS ====================

function abrirModalTableroGeneral() {
  const modal = document.getElementById('modal-tablero-general');
  if (!modal) return;

  const anio = AppState.matrizAnio || '2026';
  const mesFiltro = AppState.matrizMes || 'todos';
  const metricas = calcularMetricasPlanHyS(anio, mesFiltro);
  const totalProvincial = metricas.totalSedesProvincia || 452;

  // 1. Pilares Estratégicos del Tablero
  // Card 1: Stock Total
  const elStockVis = document.getElementById('tablero-kpi-stock-visitadas');
  const elStockPct = document.getElementById('tablero-kpi-stock-pct');
  const elStockBar = document.getElementById('tablero-kpi-stock-bar');
  if (elStockVis) elStockVis.textContent = metricas.sedesVisitadasAnio;
  const pctStock = ((metricas.sedesVisitadasAnio / totalProvincial) * 100).toFixed(1);
  if (elStockPct) elStockPct.textContent = `${pctStock}% del Plan Cubierto (${totalProvincial - metricas.sedesVisitadasAnio} pendientes)`;
  if (elStockBar) elStockBar.style.width = `${Math.min(100, parseFloat(pctStock))}%`;

  // Card 2: Avance Mensual
  const elMesVis = document.getElementById('tablero-kpi-mes-visitadas');
  const elMesEst = document.getElementById('tablero-kpi-mes-estado');
  const elMesBar = document.getElementById('tablero-kpi-mes-bar');
  let visitasMesActivo = 0;
  if (mesFiltro !== 'todos') {
    const mCod = (parseInt(mesFiltro, 10) < 10 ? '0' : '') + parseInt(mesFiltro, 10);
    visitasMesActivo = metricas.visitasPorMes[mCod] ? metricas.visitasPorMes[mCod].size : 0;
  } else {
    // Tomar el último mes con actividad
    for (let m = 12; m >= 1; m--) {
      const mCod = (m < 10 ? '0' : '') + m;
      if (metricas.visitasPorMes[mCod] && metricas.visitasPorMes[mCod].size > 0) {
        visitasMesActivo = metricas.visitasPorMes[mCod].size;
        break;
      }
    }
  }
  if (elMesVis) elMesVis.textContent = visitasMesActivo;
  const pctMes = Math.min(100, Math.round((visitasMesActivo / 25) * 100));
  if (elMesEst) {
    elMesEst.textContent = visitasMesActivo >= 25 ? `✓ Meta cumplida (${visitasMesActivo} sedes)` : `${visitasMesActivo} de 25-30 sedes (${pctMes}%)`;
  }
  if (elMesBar) elMesBar.style.width = `${pctMes}%`;

  // Card 3: Acumulado
  const elAcumVis = document.getElementById('tablero-kpi-acum-visitadas');
  const elAcumDes = document.getElementById('tablero-kpi-acum-desvio');
  const elAcumBar = document.getElementById('tablero-kpi-acum-bar');
  let mesEvaluado = 12;
  const hoy = new Date();
  if (anio === hoy.getFullYear().toString()) {
    mesEvaluado = hoy.getMonth() + 1;
  }
  let sedesAcumuladasSet = new Set();
  for (let m = 1; m <= mesEvaluado; m++) {
    const mCod = (m < 10 ? '0' : '') + m;
    if (metricas.visitasPorMes[mCod]) {
      metricas.visitasPorMes[mCod].forEach(id => sedesAcumuladasSet.add(id));
    }
  }
  const cantAcum = sedesAcumuladasSet.size;
  const metaMinAcum = mesEvaluado * 25;
  if (elAcumVis) elAcumVis.textContent = cantAcum;
  if (elAcumDes) {
    elAcumDes.textContent = cantAcum >= metaMinAcum ? `✓ Al día (Meta a Mes ${mesEvaluado}: ${metaMinAcum})` : `Meta a Mes ${mesEvaluado}: ${metaMinAcum} (-${metaMinAcum - cantAcum})`;
  }
  const pctAcum = metaMinAcum > 0 ? Math.min(100, Math.round((cantAcum / metaMinAcum) * 100)) : 0;
  if (elAcumBar) elAcumBar.style.width = `${pctAcum}%`;

  // Card 4: Superficie > 1000 m²
  const elSupCon = document.getElementById('tablero-kpi-sup-con-med');
  const elSupTot = document.getElementById('tablero-kpi-sup-total');
  const elSupSin = document.getElementById('tablero-kpi-sup-sin-dato');
  const elSupBar = document.getElementById('tablero-kpi-sup-bar');
  if (elSupCon) elSupCon.textContent = metricas.sedesMayor1000ConMediciones;
  if (elSupTot) elSupTot.textContent = metricas.sedesMayor1000;
  if (elSupSin) {
    elSupSin.textContent = metricas.sedesSinDatoM2 > 0 ? `${metricas.sedesSinDatoM2} sedes sin dato de m²` : `${metricas.sedesMayor1000SinMediciones} pendientes de medición`;
  }
  const pctSup = metricas.sedesMayor1000 > 0 ? Math.round((metricas.sedesMayor1000ConMediciones / metricas.sedesMayor1000) * 100) : 0;
  if (elSupBar) elSupBar.style.width = `${pctSup}%`;

  // 2. Tabla de Evolución Mensual (Enero a Diciembre)
  const tablaBody = document.getElementById('tablero-tabla-meses-body');
  if (tablaBody) {
    let htmlFilas = '';
    let acumSedesSet = new Set();
    for (let m = 1; m <= 12; m++) {
      const mCod = (m < 10 ? '0' : '') + m;
      const sedesMesSet = metricas.visitasPorMes[mCod] || new Set();
      const cantMes = sedesMesSet.size;
      sedesMesSet.forEach(id => acumSedesSet.add(id));
      const acumReal = acumSedesSet.size;
      const metaMin = m * 25;
      const metaMax = m * 30;
      const pctPlan = ((acumReal / totalProvincial) * 100).toFixed(1);

      let badgeMes = '';
      if (cantMes >= 25) {
        badgeMes = `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">✓ Cumplido (${cantMes})</span>`;
      } else if (cantMes > 0) {
        badgeMes = `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">${cantMes}/25 (${Math.round((cantMes/25)*100)}%)</span>`;
      } else {
        badgeMes = `<span class="text-slate-400 font-mono text-[11px]">-</span>`;
      }

      htmlFilas += `
        <tr class="hover:bg-slate-50 border-b border-slate-100 text-xs">
          <td class="py-2 px-3 font-bold text-slate-800">${MESES_NOMBRES[m-1]}</td>
          <td class="py-2 px-3 text-center font-bold ${cantMes > 0 ? 'text-blue-900 bg-blue-50/50' : 'text-slate-400'}">${cantMes}</td>
          <td class="py-2 px-3 text-center text-slate-600 font-semibold">25 - 30</td>
          <td class="py-2 px-3 text-center">${badgeMes}</td>
          <td class="py-2 px-3 text-center font-black text-emerald-800">${acumReal}</td>
          <td class="py-2 px-3 text-center text-slate-500 font-medium">${metaMin} - ${metaMax}</td>
          <td class="py-2 px-3 text-center font-bold text-slate-700">${pctPlan}%</td>
        </tr>
      `;
    }
    tablaBody.innerHTML = htmlFilas;
  }

  // 3. Distribución de actividades y conteo general
  let totalActs = 0;
  const conteoPorActividad = {};
  Object.values(AppState.actividadesRegistradas).forEach(acts => {
    acts.forEach(a => {
      totalActs++;
      const cat = CATALOGO_ACTIVIDADES[normalizarTipoActividad(a.tipoActividad)] || { nombre: a.tipoActividad };
      const nom = cat.nombre;
      conteoPorActividad[nom] = (conteoPorActividad[nom] || 0) + 1;
    });
  });

  const totalActsEl = document.getElementById('metric-total-acts');
  if (totalActsEl) totalActsEl.textContent = totalActs;

  const listContainer = document.getElementById('metric-lista-actividades');
  if (listContainer) {
    listContainer.innerHTML = '';
    const sorted = Object.entries(conteoPorActividad).sort((a, b) => b[1] - a[1]);
    if (sorted.length === 0) {
      listContainer.innerHTML = '<div class="text-xs text-slate-400 py-3 text-center">Aún no hay actividades registradas en el sistema.</div>';
    } else {
      sorted.forEach(([nombre, count]) => {
        const pct = Math.min(100, Math.round((count / totalProvincial) * 100));
        const div = document.createElement('div');
        div.className = 'space-y-1';
        div.innerHTML = `
          <div class="flex justify-between text-xs">
            <span class="font-semibold text-slate-700">${escapeHtml(nombre)}</span>
            <span class="font-bold text-blue-900">${count} (${pct}% cobertura)</span>
          </div>
          <div class="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
            <div class="bg-blue-600 h-1.5 rounded-full" style="width: ${pct}%"></div>
          </div>
        `;
        listContainer.appendChild(div);
      });
    }
  }

  // Actualizar enlace directo a Google Sheets
  if (AppState.sheetSuperficiesUrl) {
    const btnLink = document.getElementById('tablero-btn-abrir-sheet');
    if (btnLink) btnLink.href = AppState.sheetSuperficiesUrl;
  }

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.abrirModalTableroGeneral = abrirModalTableroGeneral;

// ==================== ESTADÍSTICA MENSUAL (SEDES & PARTICIPACIÓN DE TAREAS) ====================

function abrirModalEstadisticaMensual(mesDeseado = null, anioDeseado = null) {
  const modal = document.getElementById('modal-estadistica-mensual');
  if (!modal) return;

  const anioActual = anioDeseado || AppState.matrizAnio || '2026';
  const anioSelect = document.getElementById('stat-mes-anio');
  if (anioSelect) anioSelect.value = anioActual;

  // Llenar selector de meses si no tiene opciones completas
  const mesSelect = document.getElementById('stat-mes-selector');
  if (mesSelect) {
    let mesSeleccionado = mesDeseado || (AppState.matrizMes !== 'todos' ? AppState.matrizMes : null);
    
    // Si no hay mes seleccionado, buscar el mes más reciente con actividades
    if (!mesSeleccionado) {
      const metricas = calcularMetricasPlanHyS(anioActual, 'todos');
      for (let m = 12; m >= 1; m--) {
        const mCod = (m < 10 ? '0' : '') + m;
        if (metricas.visitasPorMes[mCod] && metricas.visitasPorMes[mCod].size > 0) {
          mesSeleccionado = mCod;
          break;
        }
      }
      if (!mesSeleccionado) mesSeleccionado = '09'; // Default a Septiembre si no hay nada
    }

    mesSelect.innerHTML = MESES_NOMBRES.map((nombre, idx) => {
      const cod = (idx + 1 < 10 ? '0' : '') + (idx + 1);
      return `<option value="${cod}" ${cod === mesSeleccionado ? 'selected' : ''}>${cod} - ${nombre}</option>`;
    }).join('');
  }

  renderEstadisticaMensualModal();
  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.abrirModalEstadisticaMensual = abrirModalEstadisticaMensual;

function renderEstadisticaMensualModal() {
  const anio = (document.getElementById('stat-mes-anio')?.value || AppState.matrizAnio || '2026').trim();
  const mes = (document.getElementById('stat-mes-selector')?.value || '09').trim();
  const mesIdx = parseInt(mes, 10) - 1;
  const mesNombre = MESES_NOMBRES[mesIdx] || `Mes ${mes}`;

  const lblMes = document.getElementById('stat-lbl-mes-actual');
  if (lblMes) lblMes.textContent = `${mesNombre} ${anio === 'todos' ? '' : anio}`;

  // 1. Recopilar actividades y establecimientos visitados en ese año y mes
  const sedesVisitadasMap = new Map(); // idEst -> { est, actsMes: [] }
  const conteoTareas = {};
  const sedesPorTarea = {};
  let totalTareasMes = 0;
  let sedesMayor1000Visitadas = 0;
  let sedesMayor1000ConMed = 0;

  Object.values(AppState.establecimientos).forEach(est => {
    const acts = obtenerActividadesDeSede(est);
    const actsMes = acts.filter(a => {
      if (anio !== 'todos') {
        const aAnio = extraerAnioDeFecha(a.fechaActividad);
        if (aAnio !== anio) return false;
      }
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      if (!mInfo || !mInfo.mes) return false;
      const mCod = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
      return mCod === mes;
    });

    if (actsMes.length > 0) {
      sedesVisitadasMap.set(est.id, { est, actsMes });
      const numSup = Number(est.superficie);
      if (numSup >= 1000) {
        sedesMayor1000Visitadas++;
        const tieneMed = acts.some(a => {
          const norm = normalizarTipoActividad(a.tipoActividad);
          return norm === 'medicion_pat' || norm === 'medicion_ruido' || norm === 'medicion_iluminacion';
        });
        if (tieneMed) sedesMayor1000ConMed++;
      }

      actsMes.forEach(a => {
        totalTareasMes++;
        const tipoNorm = normalizarTipoActividad(a.tipoActividad);
        conteoTareas[tipoNorm] = (conteoTareas[tipoNorm] || 0) + 1;
        if (!sedesPorTarea[tipoNorm]) sedesPorTarea[tipoNorm] = new Set();
        sedesPorTarea[tipoNorm].add(est.id);
      });
    }
  });

  const cantSedesVisitadas = sedesVisitadasMap.size;

  // 2. Actualizar KPIs del encabezado
  const elVis = document.getElementById('stat-kpi-sedes-visitadas');
  const elVisPct = document.getElementById('stat-kpi-sedes-pct');
  const elVisBar = document.getElementById('stat-kpi-sedes-bar');
  const elBadgeCumplimiento = document.getElementById('stat-mes-badge-cumplimiento');
  if (elVis) elVis.textContent = cantSedesVisitadas;
  const pctMeta = Math.min(100, Math.round((cantSedesVisitadas / 25) * 100));
  if (elVisPct) elVisPct.textContent = `${pctMeta}% de meta (25-30)`;
  if (elVisBar) elVisBar.style.width = `${pctMeta}%`;

  if (elBadgeCumplimiento) {
    if (cantSedesVisitadas >= 25) {
      elBadgeCumplimiento.className = 'text-xs font-extrabold px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300';
      elBadgeCumplimiento.textContent = `✓ Meta Mensual Cumplida (${cantSedesVisitadas} sedes visitadas)`;
    } else if (cantSedesVisitadas > 0) {
      elBadgeCumplimiento.className = 'text-xs font-extrabold px-3 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300';
      elBadgeCumplimiento.textContent = `⏳ En curso: ${cantSedesVisitadas} de 25-30 sedes (${pctMeta}%)`;
    } else {
      elBadgeCumplimiento.className = 'text-xs font-extrabold px-3 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-300';
      elBadgeCumplimiento.textContent = 'Sin visitas registradas en este mes';
    }
  }

  const elTotTareas = document.getElementById('stat-kpi-total-tareas');
  const elPromTareas = document.getElementById('stat-kpi-promedio-tareas');
  if (elTotTareas) elTotTareas.textContent = totalTareasMes;
  const promTareas = cantSedesVisitadas > 0 ? (totalTareasMes / cantSedesVisitadas).toFixed(1) : '0';
  if (elPromTareas) elPromTareas.textContent = promTareas;

  // Tarea de mayor participación
  let topTareaKey = null;
  let topTareaCount = 0;
  Object.entries(conteoTareas).forEach(([tKey, tCount]) => {
    if (tCount > topTareaCount) {
      topTareaCount = tCount;
      topTareaKey = tKey;
    }
  });

  const elTopNom = document.getElementById('stat-kpi-tarea-top-nombre');
  const elTopCant = document.getElementById('stat-kpi-tarea-top-cant');
  const elTopPct = document.getElementById('stat-kpi-tarea-top-pct');
  const elTopBar = document.getElementById('stat-kpi-tarea-top-bar');

  if (topTareaKey && totalTareasMes > 0) {
    const cat = CATALOGO_ACTIVIDADES[topTareaKey] || { nombre: topTareaKey, icono: '📋' };
    if (elTopNom) elTopNom.innerHTML = `${cat.icono || '📋'} ${escapeHtml(cat.nombre)}`;
    if (elTopCant) elTopCant.textContent = `${topTareaCount} tareas`;
    const topPct = ((topTareaCount / totalTareasMes) * 100).toFixed(1);
    if (elTopPct) elTopPct.textContent = `${topPct}% de participación`;
    if (elTopBar) elTopBar.style.width = `${Math.min(100, parseFloat(topPct))}%`;
  } else {
    if (elTopNom) elTopNom.textContent = 'Sin actividades';
    if (elTopCant) elTopCant.textContent = '0 tareas';
    if (elTopPct) elTopPct.textContent = '0%';
    if (elTopBar) elTopBar.style.width = '0%';
  }

  // Sedes >1000m² visitadas
  const elSupVis = document.getElementById('stat-kpi-sup-visitadas');
  const elSupMed = document.getElementById('stat-kpi-sup-con-med');
  const elSupBar = document.getElementById('stat-kpi-sup-bar');
  if (elSupVis) elSupVis.textContent = sedesMayor1000Visitadas;
  if (elSupMed) elSupMed.textContent = `${sedesMayor1000ConMed} con mediciones`;
  const pctSup = sedesMayor1000Visitadas > 0 ? Math.round((sedesMayor1000ConMed / sedesMayor1000Visitadas) * 100) : 0;
  if (elSupBar) elSupBar.style.width = `${pctSup}%`;

  // 3. Renderizar Tabla de Participación de Tareas
  const tbodyTareas = document.getElementById('stat-tabla-tareas-body');
  const tfootTareas = document.getElementById('stat-tabla-tareas-foot');

  if (tbodyTareas) {
    if (totalTareasMes === 0) {
      tbodyTareas.innerHTML = `
        <tr>
          <td colspan="5" class="py-10 text-center text-slate-400 text-xs font-semibold">
            <i class="fa-regular fa-calendar-xmark text-3xl mb-2 block text-slate-300"></i>
            No se registraron tareas ni visitas para el mes de ${mesNombre} (${anio}).
          </td>
        </tr>
      `;
      if (tfootTareas) tfootTareas.innerHTML = '';
    } else {
      // Ordenar tareas de mayor a menor cantidad
      const sortedTareas = Object.entries(conteoTareas).sort((a, b) => b[1] - a[1]);
      let htmlFilasTareas = '';

      sortedTareas.forEach(([tKey, count]) => {
        const cat = CATALOGO_ACTIVIDADES[tKey] || { nombre: tKey, icono: '📋', codigo: tKey, color: '#4f46e5' };
        const sharePct = ((count / totalTareasMes) * 100).toFixed(1);
        const sedesRecibieron = sedesPorTarea[tKey] ? sedesPorTarea[tKey].size : 0;
        const pctSedes = cantSedesVisitadas > 0 ? Math.round((sedesRecibieron / cantSedesVisitadas) * 100) : 0;
        const colorBarra = cat.color || '#4f46e5';

        htmlFilasTareas += `
          <tr class="hover:bg-slate-50 border-b border-slate-100 text-xs transition">
            <td class="py-2.5 px-4 font-semibold text-slate-900 flex items-center gap-2.5">
              <span class="text-base">${cat.icono || '📋'}</span>
              <div>
                <div class="font-bold text-slate-900">${escapeHtml(cat.nombre)}</div>
                <div class="text-[10px] text-slate-500 font-mono">Código: ${cat.codigo || tKey}</div>
              </div>
            </td>
            <td class="py-2.5 px-3 text-center font-extrabold text-blue-900 text-sm whitespace-nowrap">
              ${count}
            </td>
            <td class="py-2.5 px-4">
              <div class="flex items-center justify-between text-xs font-bold text-slate-700 mb-1">
                <span>${sharePct}%</span>
                <span class="text-[10px] text-slate-400 font-normal">${count} de ${totalTareasMes} tareas</span>
              </div>
              <div class="w-full bg-slate-100 rounded-full h-2 overflow-hidden shadow-2xs">
                <div class="h-2 rounded-full transition-all duration-500" style="width: ${sharePct}%; background-color: ${colorBarra};"></div>
              </div>
            </td>
            <td class="py-2.5 px-3 text-center font-bold text-slate-700 whitespace-nowrap">
              ${sedesRecibieron} sedes
            </td>
            <td class="py-2.5 px-3 text-center whitespace-nowrap">
              <span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${pctSedes >= 80 ? 'bg-emerald-100 text-emerald-800' : (pctSedes >= 40 ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-700')}">
                ${pctSedes}%
              </span>
            </td>
          </tr>
        `;
      });

      tbodyTareas.innerHTML = htmlFilasTareas;

      if (tfootTareas) {
        tfootTareas.innerHTML = `
          <tr>
            <td class="py-2.5 px-4 font-black">TOTAL TAREAS DEL MES</td>
            <td class="py-2.5 px-3 text-center font-black text-blue-900 text-sm">${totalTareasMes}</td>
            <td class="py-2.5 px-4 font-black">100.0% de participación</td>
            <td class="py-2.5 px-3 text-center font-black">${cantSedesVisitadas} sedes visitadas</td>
            <td class="py-2.5 px-3 text-center font-black">-</td>
          </tr>
        `;
      }
    }
  }

  // 4. Renderizar Listado de Establecimientos Visitados en el Mes
  const tbodySedes = document.getElementById('stat-tabla-sedes-visitadas-body');
  const lblCantSedes = document.getElementById('stat-lbl-cant-sedes-lista');
  if (lblCantSedes) lblCantSedes.textContent = cantSedesVisitadas;

  if (tbodySedes) {
    if (cantSedesVisitadas === 0) {
      tbodySedes.innerHTML = `
        <tr>
          <td colspan="7" class="py-8 text-center text-slate-400 text-xs font-semibold">
            No hay establecimientos visitados en este mes.
          </td>
        </tr>
      `;
    } else {
      let htmlFilasSedes = '';
      const arrayVisitadas = Array.from(sedesVisitadasMap.values());
      
      arrayVisitadas.forEach(({ est, actsMes }) => {
        const numSup = Number(est.superficie);
        let supBadge = '';
        if (numSup >= 1000) {
          supBadge = `<span class="px-1.5 py-0.5 rounded bg-purple-100 text-purple-900 font-extrabold text-[10px] border border-purple-300">⚡ ${numSup} m²</span>`;
        } else if (numSup > 0) {
          supBadge = `<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">${numSup} m²</span>`;
        } else {
          supBadge = `<span class="text-slate-400 text-[10px] font-mono">-</span>`;
        }

        // Badges de tareas que tuvo esta sede en el mes
        const tareasSedeHtml = actsMes.map(a => {
          const cat = CATALOGO_ACTIVIDADES[normalizarTipoActividad(a.tipoActividad)] || { nombre: a.tipoActividad, codigo: a.tipoActividad };
          return `<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-semibold" title="${escapeHtml(cat.nombre)} (${formatearFechaDdmmaaa(a.fechaActividad)})">${cat.codigo || cat.nombre}</span>`;
        }).join(' ');

        htmlFilasSedes += `
          <tr class="hover:bg-blue-50/40 border-b border-slate-100 text-xs transition cursor-pointer" onclick="cerrarModal('modal-estadistica-mensual'); irAFichaEstablecimiento('${est.id}');">
            <td class="py-2.5 px-3 font-mono font-bold text-slate-700 whitespace-nowrap bg-white">
              ${est.nroEstab ? '#' + est.nroEstab : '-'}
            </td>
            <td class="py-2.5 px-3 font-semibold text-slate-900 max-w-[200px] truncate" title="${escapeHtml(est.nombreEstablecimiento)}">
              ${escapeHtml(est.nombreEstablecimiento)}
            </td>
            <td class="py-2.5 px-3 text-slate-600 max-w-[160px] truncate" title="${escapeHtml(est.organismo)}">
              ${escapeHtml(est.organismo)}
            </td>
            <td class="py-2.5 px-3 text-slate-500 whitespace-nowrap">
              ${escapeHtml(est.localidad)}
            </td>
            <td class="py-2.5 px-2 text-center whitespace-nowrap">
              ${supBadge}
            </td>
            <td class="py-2.5 px-3">
              <div class="flex flex-wrap gap-1">
                ${tareasSedeHtml}
              </div>
            </td>
            <td class="py-2.5 px-3 text-right whitespace-nowrap">
              <button onclick="cerrarModal('modal-estadistica-mensual'); irAFichaEstablecimiento('${est.id}'); event.stopPropagation();" class="text-xs text-blue-700 hover:text-blue-900 font-bold p-1 hover:bg-blue-100 rounded flex items-center gap-1 ml-auto">
                <span>Ficha</span>
                <i class="fa-solid fa-arrow-right"></i>
              </button>
            </td>
          </tr>
        `;
      });

      tbodySedes.innerHTML = htmlFilasSedes;
    }
  }
}
window.renderEstadisticaMensualModal = renderEstadisticaMensualModal;

// ==================== GESTIÓN DE SUPERFICIE (m²) ====================

function abrirModalEditarSuperficie(estId) {
  const est = AppState.establecimientos[estId];
  if (!est) return;

  const modal = document.getElementById('modal-editar-superficie');
  if (!modal) return;

  const idInput = document.getElementById('edit-sup-id-est');
  if (idInput) idInput.value = est.id;

  const elNom = document.getElementById('edit-sup-nombre');
  if (elNom) elNom.textContent = `${est.nombreEstablecimiento} ${est.nroEstab ? '(N° ' + est.nroEstab + ')' : ''}`;

  const elOrg = document.getElementById('edit-sup-organismo');
  if (elOrg) elOrg.textContent = `Organismo: ${est.organismo}`;

  const elLoc = document.getElementById('edit-sup-localidad');
  if (elLoc) elLoc.textContent = `Localidad: ${est.localidad} • ${est.domicilio}`;

  const m2Input = document.getElementById('edit-sup-m2-input');
  if (m2Input) {
    m2Input.value = est.superficie || '';
    actualizarBadgePreviewSuperficie(est.superficie);
    setTimeout(() => m2Input.focus(), 100);
  }

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.abrirModalEditarSuperficie = abrirModalEditarSuperficie;

function actualizarBadgePreviewSuperficie(val) {
  const preview = document.getElementById('edit-sup-badge-preview');
  if (!preview) return;
  const num = Number(val);
  if (!val || isNaN(num) || num <= 0) {
    preview.className = 'p-2.5 rounded-lg border text-xs font-semibold flex items-center gap-2 bg-slate-100 border-slate-200 text-slate-600';
    preview.innerHTML = '<i class="fa-solid fa-info-circle"></i><span>Ingrese los m² para verificar requerimientos</span>';
  } else if (num >= 1000) {
    preview.className = 'p-2.5 rounded-lg border text-xs font-semibold flex items-center gap-2 bg-purple-50 border-purple-300 text-purple-900';
    preview.innerHTML = '<i class="fa-solid fa-bolt text-purple-600"></i><span><strong>Superficie ≥ 1.000 m²</strong>: Requiere mediciones técnicas obligatorias (PAT, Ruido, Iluminación).</span>';
  } else {
    preview.className = 'p-2.5 rounded-lg border text-xs font-semibold flex items-center gap-2 bg-emerald-50 border-emerald-300 text-emerald-900';
    preview.innerHTML = '<i class="fa-solid fa-check-circle text-emerald-600"></i><span><strong>Superficie &lt; 1.000 m²</strong>: No requiere mediciones de gran superficie.</span>';
  }
}
window.actualizarBadgePreviewSuperficie = actualizarBadgePreviewSuperficie;

async function confirmarGuardadoSuperficieModal(event) {
  if (event) event.preventDefault();
  const idEst = document.getElementById('edit-sup-id-est')?.value;
  const m2Val = document.getElementById('edit-sup-m2-input')?.value;
  if (!idEst) return;

  await guardarSuperficieEstablecimiento(idEst, m2Val);
  cerrarModal('modal-editar-superficie');
}
window.confirmarGuardadoSuperficieModal = confirmarGuardadoSuperficieModal;

async function guardarSuperficieEstablecimiento(idEst, m2) {
  const est = AppState.establecimientos[idEst];
  if (!est) return;

  const numM2 = Number(m2);
  const m2Limpio = (!isNaN(numM2) && numM2 > 0) ? numM2 : '';
  est.superficie = m2Limpio;
  est.requiereMediciones = (numM2 >= 1000);

  if (!AppState.superficies) AppState.superficies = {};
  AppState.superficies[idEst] = {
    idSede: idEst,
    nroEstab: est.nroEstab,
    superficie: est.superficie,
    requiereMediciones: est.requiereMediciones
  };

  try {
    localStorage.setItem(STORAGE_KEYS.SUPERFICIES_DB, JSON.stringify(AppState.superficies));
  } catch (e) {}

  mostrarToast(`Guardando ${est.superficie || 0} m² para ${est.nombreEstablecimiento}...`);

  // Actualizar vistas inmediatas
  if (AppState.establecimientoSeleccionado && AppState.establecimientoSeleccionado.id === idEst) {
    renderFichaEstablecimiento(est);
  }
  renderMatrizAnual();

  // Enviar a Google Apps Script en segundo plano
  try {
    const url = `${getWebhookUrl()}?action=guardar_superficie&idSede=${encodeURIComponent(idEst)}&nroEstab=${encodeURIComponent(est.nroEstab || '')}&superficie=${encodeURIComponent(est.superficie)}`;
    const res = await fetch(url);
    const json = await res.json();
    if (json && json.status === 'success') {
      mostrarToast(`✅ Superficie guardada en Google Sheets: ${est.superficie} m²`);
    } else {
      mostrarToast(`⚠️ Superficie guardada localmente (${est.superficie} m²). Se sincronizará con Sheets.`);
    }
  } catch (err) {
    console.warn('Error enviando superficie a Google Sheets:', err);
    mostrarToast(`⚠️ Guardado localmente (${est.superficie} m²). Se sincronizará en la próxima conexión.`);
  }
}
window.guardarSuperficieEstablecimiento = guardarSuperficieEstablecimiento;

// ==================== GESTIÓN DE CARPETAS MENSUALES DRIVE ====================


function abrirModalCarpetasMensuales() {
  const modal = document.getElementById('modal-carpetas-mensuales');
  const container = document.getElementById('lista-carpetas-mensuales') || document.getElementById('lista-carpetas-mensuales-modal');
  if (!modal) return;

  if (container) {
    container.innerHTML = '';

    const ahora = new Date();
    const anioActual = ahora.getFullYear();
    const mesActual = ahora.getMonth() + 1;
    const limitePeriodoNum = (anioActual * 100) + mesActual;

    // Mapa canónico para evitar duplicados: canonKey (YYYY-MM) -> info
    const mapaMeses = {};

    // 1. Contar documentos por mes a partir de todas las actividades cargadas (hasta el mes actual)
    Object.values(AppState.actividadesRegistradas || {}).forEach(acts => {
      acts.forEach(a => {
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        if (!mInfo || !mInfo.key || !mInfo.anio || !mInfo.mes) return;
        const pNum = (mInfo.anio * 100) + mInfo.mes;
        // Filtrar estrictamente meses futuros o fechas anómalas
        if (pNum > limitePeriodoNum || mInfo.anio < 2020) return;

        const canonKey = mInfo.key;
        if (!mapaMeses[canonKey]) {
          mapaMeses[canonKey] = {
            key: canonKey,
            anio: mInfo.anio,
            mes: mInfo.mes,
            label: mInfo.label,
            count: 0,
            docsConUrl: 0,
            url: ''
          };
        }
        mapaMeses[canonKey].count++;
        if (a.fileUrl) mapaMeses[canonKey].docsConUrl++;
      });
    });

    // 2. Incorporar carpetas Drive registradas en AppState.carpetasMensuales (hasta el mes actual)
    Object.entries(AppState.carpetasMensuales || {}).forEach(([k, folderData]) => {
      if (!folderData) return;
      const mMatch = String(k).match(/^(\d{4})[-_\.]?(\d{2})/);
      if (!mMatch) return;
      const y = parseInt(mMatch[1], 10);
      const m = parseInt(mMatch[2], 10);
      const pNum = (y * 100) + m;
      if (pNum > limitePeriodoNum || y < 2020) return;

      const mesPad = m < 10 ? '0' + m : '' + m;
      const canonKey = `${y}-${mesPad}`;
      const mesNombre = (MESES_NOMBRES && MESES_NOMBRES[m - 1]) ? MESES_NOMBRES[m - 1] : '';
      const fallbackLabel = `${canonKey} (${mesNombre})`;

      if (!mapaMeses[canonKey]) {
        mapaMeses[canonKey] = {
          key: canonKey,
          anio: y,
          mes: m,
          label: folderData.label || fallbackLabel,
          count: 0,
          docsConUrl: 0,
          url: folderData.url || ''
        };
      } else {
        if (folderData.url) mapaMeses[canonKey].url = folderData.url;
        if (folderData.label && folderData.label.includes('_')) {
          mapaMeses[canonKey].label = folderData.label;
        }
      }
    });

    // 3. Asegurar que el mes actual siempre esté disponible
    const mesActualStr = mesActual < 10 ? '0' + mesActual : '' + mesActual;
    const canonActualKey = `${anioActual}-${mesActualStr}`;
    const mesActualNombre = (MESES_NOMBRES && MESES_NOMBRES[mesActual - 1]) ? MESES_NOMBRES[mesActual - 1] : '';
    if (!mapaMeses[canonActualKey]) {
      const folderActual = AppState.carpetasMensuales[canonActualKey] || {};
      mapaMeses[canonActualKey] = {
        key: canonActualKey,
        anio: anioActual,
        mes: mesActual,
        label: folderActual.label || `${canonActualKey}_${mesActualNombre.toUpperCase()}`,
        count: 0,
        docsConUrl: 0,
        url: folderActual.url || ''
      };
    }

    // 4. Ordenar estrictamente de forma descendente (del mes actual hacia atrás)
    const sortedKeys = Object.keys(mapaMeses).sort((a, b) => {
      const [ay, am] = a.split('-').map(Number);
      const [by, bm] = b.split('-').map(Number);
      return (by * 100 + bm) - (ay * 100 + am);
    });

    sortedKeys.forEach(k => {
      const info = mapaMeses[k];
      const url = info.url || (AppState.carpetasMensuales[k] ? AppState.carpetasMensuales[k].url : '');
      const partes = k.split('-');
      const anioNum = partes[0] || '';
      const mesNum = partes[1] || '';

      const card = document.createElement('div');
      card.style.cssText = 'background:#fff;border:1px solid var(--border-table);padding:10px 14px;border-radius:2px;display:flex;align-items:center;justify-content:space-between;gap:12px;';
      card.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:34px;height:34px;border-radius:2px;background:#FBEFE6;color:var(--alert);display:flex;align-items:center;justify-content:center;font-size:16px;">
            <i class="fa-solid fa-folder-open"></i>
          </div>
          <div>
            <div style="font-weight:600;font-size:13px;color:var(--text-main);">${escapeHtml(info.label)}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
              ${info.count} informe(s) relevados · ${info.docsConUrl} con acceso directo
            </div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          ${url ? `
            <a href="${url}" target="_blank" style="background:#0F4C5C;color:#fff;font-size:11px;font-weight:600;padding:5px 10px;border-radius:2px;text-decoration:none;display:inline-flex;align-items:center;gap:4px;" title="Abrir carpeta mensual en Google Drive">
              <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:10px;"></i>
              <span>Abrir en Drive</span>
            </a>
          ` : `
            <button type="button" onclick="abrirCarpetaMensualParaClave('${k}')" class="chip" style="min-height:30px;padding:3px 8px;font-size:11px;display:inline-flex;align-items:center;gap:4px;">
              <i class="fa-brands fa-google-drive" style="color:var(--primary);"></i>
              <span>Ver en Drive</span>
            </button>
          `}
          <button type="button" class="chip" onclick="generarReporteMensualPdf('${mesNum}', '${anioNum}')" style="min-height:30px;padding:3px 8px;font-size:11px;color:var(--alert);" title="Exportar reporte PDF de este mes">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="chip" onclick="descargarZipMesClave('${k}', this)" style="min-height:30px;padding:3px 8px;font-size:11px;color:#0F4C5C;font-weight:600;" title="Descargar paquete ZIP con todos los documentos de este mes">
            <i class="fa-solid fa-file-zipper"></i> ZIP
          </button>
        </div>
      `;
      container.appendChild(card);
    });
  }

  // Pre-renderizar también la lista de organismos
  renderOrganismosDriveModal();

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.abrirModalCarpetasMensuales = abrirModalCarpetasMensuales;

function renderOrganismosDriveModal() {
  const container = document.getElementById('lista-organismos-drive');
  if (!container) return;
  container.innerHTML = '';

  const orgsMap = new Map();
  Object.values(AppState.establecimientos).forEach(e => {
    const org = e.organismo || 'Sin Organismo';
    if (!orgsMap.has(org)) {
      orgsMap.set(org, { nombre: org, sedes: 0, docs: 0 });
    }
    const item = orgsMap.get(org);
    item.sedes++;
    const acts = obtenerActividadesDeSede(e);
    item.docs += acts.length;
  });

  const sortedOrgs = Array.from(orgsMap.values()).sort((a,b) => b.sedes - a.sedes);

  sortedOrgs.forEach(item => {
    const prefijo = obtenerAbreviaturaOrganismo(item.nombre);
    const card = document.createElement('div');
    card.style.cssText = 'background:#fff;border:1px solid var(--border-table);padding:10px 14px;border-radius:2px;display:flex;align-items:center;justify-content:space-between;gap:12px;';
    card.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <span class="m" style="background:#E3EDEF;color:#0F4C5C;font-size:11px;font-weight:700;padding:4px 7px;border-radius:2px;letter-spacing:0.04em;">
          ${prefijo}_
        </span>
        <div>
          <div style="font-weight:600;font-size:13px;color:var(--text-main);">${escapeHtml(item.nombre)}</div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
            ${item.sedes} sedes provinciales · ${item.docs} documentos cargados
          </div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <button type="button" class="chip" onclick="filtrarSedesPorOrganismoDesdeModal('${escapeHtml(item.nombre)}')" style="min-height:30px;padding:3px 8px;font-size:11px;" title="Ver todas las sedes de este organismo">
          <i class="fa-solid fa-building" style="margin-right:4px;"></i> Sedes
        </button>
        <button type="button" class="chip" onclick="verRepositorioPorOrganismoDesdeModal('${escapeHtml(item.nombre)}')" style="min-height:30px;padding:3px 8px;font-size:11px;" title="Ver todos los documentos de este organismo">
          <i class="fa-solid fa-folder-tree" style="margin-right:4px;"></i> Documentos
        </button>
        <button type="button" class="chip" onclick="buscarEnDrivePorOrganismo('${escapeHtml(item.nombre)}')" style="min-height:30px;padding:3px 8px;font-size:11px;" title="Buscar archivos de este organismo en Google Drive">
          <i class="fa-brands fa-google-drive" style="color:var(--primary);margin-right:4px;"></i> Drive
        </button>
      </div>
    `;
    container.appendChild(card);
  });
}
window.renderOrganismosDriveModal = renderOrganismosDriveModal;

function filtrarSedesPorOrganismoDesdeModal(org) {
  cerrarModal('modal-carpetas-mensuales');
  cambiarVistaPrincipal('sedes');
  AppState.filtroOrganismo = org;
  const sel = document.getElementById('filtro-organismo');
  if (sel) sel.value = org;
  renderListaEstablecimientos();
}
window.filtrarSedesPorOrganismoDesdeModal = filtrarSedesPorOrganismoDesdeModal;

function verRepositorioPorOrganismoDesdeModal(org) {
  cerrarModal('modal-carpetas-mensuales');
  cambiarVistaPrincipal('repositorio');
  AppState.repoFiltroOrg = org;
  const sel = document.getElementById('repo-filtro-org');
  if (sel) sel.value = org;
  filtrarRepositorio();
}
window.verRepositorioPorOrganismoDesdeModal = verRepositorioPorOrganismoDesdeModal;

function buscarEnDrivePorOrganismo(org) {
  const prefijo = obtenerAbreviaturaOrganismo(org);
  window.open(`https://drive.google.com/drive/search?q=${encodeURIComponent(prefijo + '_')}`, '_blank');
}
window.buscarEnDrivePorOrganismo = buscarEnDrivePorOrganismo;

function abrirCarpetaMensualSeleccionada() {
  const mesSeleccionado = AppState.repoFiltroMes;
  if (mesSeleccionado && AppState.carpetasMensuales[mesSeleccionado] && AppState.carpetasMensuales[mesSeleccionado].url) {
    window.open(AppState.carpetasMensuales[mesSeleccionado].url, '_blank');
  } else if (mesSeleccionado) {
    abrirCarpetaMensualParaClave(mesSeleccionado);
  } else {
    if (AppState.parentMensualUrl) {
      window.open(AppState.parentMensualUrl, '_blank');
    } else {
      abrirModalCarpetasMensuales();
    }
  }
}

function abrirCarpetaMensualParaClave(monthKey) {
  const cleanKey = String(monthKey || '').trim();
  const mMatch = cleanKey.match(/^(\d{4})[-_\.]?(\d{2})/);
  let canonKey = cleanKey;
  if (mMatch) {
    const y = parseInt(mMatch[1], 10);
    const m = parseInt(mMatch[2], 10);
    canonKey = `${y}-${m < 10 ? '0' : ''}${m}`;
  }
  const altKey = canonKey.replace('-', '');
  const data = AppState.carpetasMensuales[canonKey] || AppState.carpetasMensuales[altKey] || AppState.carpetasMensuales[cleanKey];
  if (data && data.url) {
    window.open(data.url, '_blank');
    return;
  }
  if (AppState.parentMensualUrl) {
    window.open(AppState.parentMensualUrl, '_blank');
  } else {
    abrirModalCarpetasMensuales();
    mostrarToast(`La carpeta para el mes ${canonKey} se generará automáticamente en Google Drive al subir el primer archivo.`);
  }
}

function abrirCarpetaParentMensualDrive() {
  if (AppState.parentMensualUrl) {
    window.open(AppState.parentMensualUrl, '_blank');
  } else {
    abrirModalCarpetasMensuales();
    mostrarToast('Consultando carpetas en Google Drive...');
  }
}

async function consultarCarpetasMensualesDrive() {
  try {
    const url = `${getWebhookUrl()}?action=get_carpetas_mensuales`;
    const res = await fetch(url);
    const json = await res.json();
    if (json && json.status === 'success') {
      if (json.parentMensualUrl) {
        AppState.parentMensualUrl = json.parentMensualUrl;
      }
      if (Array.isArray(json.carpetas)) {
        const ahora = new Date();
        const maxPeriodoNum = (ahora.getFullYear() * 100) + (ahora.getMonth() + 1);
        const freshCarpetas = {};

        json.carpetas.forEach(c => {
          const name = (c.name || '').trim();
          const mMatch = name.match(/^(\d{4})[-_\.]?(\d{2})/);
          if (!mMatch) return;
          const y = parseInt(mMatch[1], 10);
          const m = parseInt(mMatch[2], 10);
          const pNum = y * 100 + m;
          // Filtrar estrictamente meses futuros o fechas inválidas
          if (pNum > maxPeriodoNum || y < 2020) return;

          const mesStr = (m < 10 ? '0' : '') + m;
          const canonKey = `${y}-${mesStr}`;
          const mesNombre = (MESES_NOMBRES && MESES_NOMBRES[m - 1]) ? MESES_NOMBRES[m - 1] : '';
          const displayLabel = name.includes('_') ? name : `${canonKey} (${mesNombre})`;

          const item = {
            key: canonKey,
            label: displayLabel,
            url: c.url,
            id: c.id
          };
          freshCarpetas[canonKey] = item;
        });
        AppState.carpetasMensuales = freshCarpetas;
        guardarCarpetasMensualesLocal();
        actualizarBotonCarpetaMes();
        actualizarSelectorMesesSedes();
        actualizarSelectorMesesMatriz();
        renderRepositorioGlobal(false);
      }
    }
  } catch(e) {
    console.warn('Aviso al consultar carpetas mensuales en Drive:', e);
  }
}

/**
 * Función de mantenimiento: Solicita a Apps Script consolidar carpetas duplicadas en Google Drive
 */
async function consolidarCarpetasDuplicadasDrive() {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl || webhookUrl.includes('TU_WEBHOOK_URL_AQUI')) {
    mostrarToast('URL de webhook no configurada.');
    return;
  }
  mostrarToast('Consolidando carpetas duplicadas en Google Drive... aguarde.');
  try {
    const res = await fetch(`${webhookUrl}?action=consolidar_carpetas_drive`);
    const json = await res.json();
    if (json && json.status === 'success') {
      const stats = json.stats || {};
      mostrarToast(`✓ Consolidación lista: ${stats.duplicadosUnificados || 0} carpetas unificadas, ${stats.archivosMovidos || 0} archivos movidos.`);
      // Refrescar caché de carpetas locales
      AppState.carpetasEstablecimientos = {};
      localStorage.removeItem(STORAGE_KEYS.CARPETAS_ESTABLECIMIENTOS);
      if (AppState.establecimientoSeleccionado) {
        actualizarFichaLateralMaqueta(AppState.establecimientoSeleccionado);
      }
      return json;
    } else {
      mostrarToast('⚠️ Aviso al consolidar: ' + (json.message || 'Error en la respuesta'));
    }
  } catch(err) {
    console.error('Error al invocar consolidación de carpetas:', err);
    mostrarToast('⚠️ Error al contactar webhook para consolidar carpetas.');
  }
}
window.consolidarCarpetasDuplicadasDrive = consolidarCarpetasDuplicadasDrive;

// ==================== CONFIGURACIÓN ====================

function abrirModalConfiguracion() {
  const modal = document.getElementById('modal-configuracion');
  if (!modal) return;

  document.getElementById('config-webhook-url').value = getWebhookUrl();
  document.getElementById('config-drive-id').value = localStorage.getItem(STORAGE_KEYS.DRIVE_ROOT_ID) || '';
  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}

function guardarConfiguracion() {
  const url = document.getElementById('config-webhook-url').value.trim();
  const driveId = document.getElementById('config-drive-id').value.trim();

  if (url) localStorage.setItem(STORAGE_KEYS.WEBHOOK_URL, url);
  if (driveId) localStorage.setItem(STORAGE_KEYS.DRIVE_ROOT_ID, driveId);

  cerrarModal('modal-configuracion');
  mostrarToast('Configuración guardada exitosamente.');
}

// ==================== UTILIDADES ====================

function escapeHtml(text) {
  if (!text) return '';
  return text.toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function mostrarToast(msg) {
  let toast = document.getElementById('app-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'app-toast';
    toast.className = 'fixed bottom-5 right-5 z-50 bg-slate-900 text-white text-xs font-semibold px-4 py-3 rounded-lg shadow-xl flex items-center gap-2 transition transform translate-y-20 opacity-0';
    document.body.appendChild(toast);
  }
  toast.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-400"></i> <span>${escapeHtml(msg)}</span>`;
  toast.classList.remove('translate-y-20', 'opacity-0');
  setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 3500);
}

// ==========================================================================
// MÓDULO NUEVA INTERFAZ OFICIAL (MAQUETA 2026: PALETA #17202A / #0F4C5C)
// ==========================================================================

AppState.filtrosFaltantes = new Set(); // Vacío por defecto para mostrar las 452 sedes

/**
 * Compara dos fechas en formato DD/MM/AAAA o ISO devolviendo -1, 0 o 1
 */
function compararFechasDdmmaaa(f1, f2) {
  if (!f1) return -1;
  if (!f2) return 1;
  const iso1 = typeof convertirDdmmaaaAIso === 'function' ? (convertirDdmmaaaAIso(f1) || f1) : f1;
  const iso2 = typeof convertirDdmmaaaAIso === 'function' ? (convertirDdmmaaaAIso(f2) || f2) : f2;
  return String(iso1).localeCompare(String(iso2));
}
window.compararFechasDdmmaaa = compararFechasDdmmaaa;

/**
 * Conmuta la vista principal de la aplicación tipo SPA
 */
function cambiarVistaPrincipal(vistaId) {
  // Compatibilidad: 'matriz' unificada en 'metricas'
  if (vistaId === 'matriz') {
    vistaId = 'metricas';
  }

  // 1. Actualizar estado visual de los enlaces en el rail
  document.querySelectorAll('.rail .nav').forEach(el => el.classList.remove('on'));
  const activeNav = document.getElementById(`nav-${vistaId}`);
  if (activeNav) activeNav.classList.add('on');

  // 2. Ocultar todas las vistas principales
  const vistas = ['sedes', 'metricas', 'repositorio', 'logistica'];
  vistas.forEach(v => {
    const el = document.getElementById(`vista-${v}`);
    if (el) el.style.display = 'none';
  });

  // 3. Mostrar la vista seleccionada
  const target = document.getElementById(`vista-${vistaId}`);
  if (target) {
    target.style.display = (vistaId === 'sedes' ? 'flex' : 'block');
  }

  // 4. Actualizar título en el encabezado
  const titleEl = document.getElementById('header-titulo-vista');
  if (titleEl) {
    if (vistaId === 'sedes') {
      const anio = document.getElementById('filtro-anio-global')?.value || '2026';
      titleEl.textContent = `Sedes · Plan ${anio}`;
    } else if (vistaId === 'metricas') {
      titleEl.textContent = 'Plan y Avance Anual HyS';
    } else if (vistaId === 'repositorio') {
      titleEl.textContent = 'Repositorio Central de Documentos';
    } else if (vistaId === 'logistica') {
      titleEl.textContent = 'Logística & Planificación Territorial';
    }
  }

  // 5. Inicializar o refrescar contenido específico de la vista
  if (vistaId === 'sedes') {
    renderListaEstablecimientos();
    actualizarKPIsPlanMaqueta();
  } else if (vistaId === 'metricas') {
    renderVistaMetricasMaqueta();
  } else if (vistaId === 'repositorio') {
    renderFiltrosRepositorio();
    renderRepositorioGlobal();
  } else if (vistaId === 'logistica') {
    renderVistaLogistica();
  }
}
window.cambiarVistaPrincipal = cambiarVistaPrincipal;

/**
 * Conmuta los chips de filtrado rápido por tareas faltantes
 */
function toggleFiltroChipMaqueta(chipKey, btnEl) {
  if (!AppState.filtrosFaltantes) AppState.filtrosFaltantes = new Set();

  if (AppState.filtrosFaltantes.has(chipKey)) {
    AppState.filtrosFaltantes.delete(chipKey);
    if (btnEl) {
      btnEl.classList.remove('on');
      btnEl.setAttribute('aria-pressed', 'false');
    }
  } else {
    AppState.filtrosFaltantes.add(chipKey);
    if (btnEl) {
      btnEl.classList.add('on');
      btnEl.setAttribute('aria-pressed', 'true');
    }
  }

  renderListaEstablecimientos();
}
window.toggleFiltroChipMaqueta = toggleFiltroChipMaqueta;

/**
 * Renderiza la tabla maestra de sedes con los indicadores de estado ● ○ –
 */
function renderizarTablaSedesMaqueta(filtered, tbody) {
  if (!tbody) return;
  tbody.innerHTML = '';

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="14" style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px;">
          No se encontraron sedes coincidentes con los filtros seleccionados.
        </td>
      </tr>
    `;
    return;
  }

  const selectedId = AppState.establecimientoSeleccionado ? AppState.establecimientoSeleccionado.id : null;
  const fragment = document.createDocumentFragment();

  const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
  const mesFiltro = AppState.filtroMes;
  const targetMes = (mesFiltro && mesFiltro !== 'todos') ? parseInt(mesFiltro, 10) : null;

  filtered.forEach(e => {
    const isSelected = (e.id === selectedId);
    const supNum = Number(e.superficie);
    const esMayor1000 = (supNum >= 1000);

    const acts = obtenerActividadesDeSede(e);

    // Filtrar actividades según el período activo (mes y/o año) - estrictamente idéntico a la versión clásica
    const actsPeriodo = acts.filter(a => {
      if (!a || !a.fechaActividad) return false;
      const tipoN = normalizarTipoActividad(a.tipoActividad);
      const esEstudioPermanente = ['medicion_iluminacion', 'medicion_pat', 'medicion_ruido', 'analisis_agua'].includes(tipoN);
      if (anioFiltro !== 'todos') {
        const aAnio = extraerAnioDeFecha(a.fechaActividad);
        if (aAnio && aAnio !== anioFiltro && !esEstudioPermanente) return false;
      }
      if (targetMes !== null) {
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        if (!mInfo || mInfo.mes !== targetMes) return false;
      }
      return true;
    });

    const actsTipos = new Set(actsPeriodo.map(a => normalizarTipoActividad(a.tipoActividad)));

    // RGRL: en vista mensual cuenta SOLO si se realizó en dicho mes.
    // En vista anual ('todos') se incluye e.data si corresponde al año evaluado.
    let hasRGRL = actsTipos.has('confeccion_rgrl');
    if (targetMes === null && !hasRGRL && e.data) {
      const eDataAnio = e.fecha ? extraerAnioDeFecha(e.fecha) : '2026';
      if (anioFiltro === 'todos' || eDataAnio === anioFiltro) {
        hasRGRL = true;
      }
    }

    const hasRAR = actsTipos.has('confeccion_rar') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'confeccion_rar'));
    const hasVis = actsTipos.has('constancia_visita') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'constancia_visita'));
    const hasInforme = actsTipos.has('informe_tecnico') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'informe_tecnico'));
    const hasAgua = actsTipos.has('analisis_agua') || actsTipos.has('muestra_agua') || (targetMes === null && acts.some(a => ['analisis_agua', 'muestra_agua'].includes(normalizarTipoActividad(a.tipoActividad))));
    const hasPAT = actsTipos.has('medicion_pat') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_pat'));
    const hasRuido = actsTipos.has('medicion_ruido') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_ruido'));
    const hasIlum = actsTipos.has('medicion_iluminacion') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_iluminacion'));
    const hasErgo = actsTipos.has('res_886') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'res_886'));
    const hasCap = actsTipos.has('capacitaciones') || (targetMes === null && acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'capacitaciones'));

    // Mediciones específicas (PAT, Ruido, Ilum) condicionadas a >1000m²
    const patCls = hasPAT ? 'ok' : (esMayor1000 ? 'no' : 'na');
    const patDot = hasPAT ? '●' : (esMayor1000 ? '○' : '–');

    const ruidoCls = hasRuido ? 'ok' : (esMayor1000 ? 'no' : 'na');
    const ruidoDot = hasRuido ? '●' : (esMayor1000 ? '○' : '–');

    const ilumCls = hasIlum ? 'ok' : (esMayor1000 ? 'no' : 'na');
    const ilumDot = hasIlum ? '●' : (esMayor1000 ? '○' : '–');

    // Última fecha de visita registrada en el período evaluado
    let ultimaFecha = '';
    const actsParaFecha = (targetMes !== null) ? actsPeriodo : acts;
    actsParaFecha.forEach(a => {
      if (a.fechaActividad) {
        const f = formatearFechaDdmmaaa(a.fechaActividad);
        if (f && (!ultimaFecha || compararFechasDdmmaaa(f, ultimaFecha) > 0)) {
          ultimaFecha = f;
        }
      }
    });
    if (!ultimaFecha && targetMes === null && e.fecha) ultimaFecha = e.fecha;

    const tr = document.createElement('tr');
    tr.className = `sede-row ${isSelected ? 'sel' : ''}`;
    tr.dataset.estId = e.id;
    tr.onclick = () => seleccionarEstablecimiento(e.id);

    tr.innerHTML = `
      <td class="m">${e.nroEstab ? String(e.nroEstab).padStart(3, '0') : '-'}</td>
      <td>
        <strong>${escapeHtml(e.nombreEstablecimiento)}</strong>
        <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(e.organismo)} · ${escapeHtml(e.localidad)}</div>
      </td>
      <td style="text-align:right" class="m ${supNum > 0 ? '' : 'na'}">
        ${supNum > 0 ? supNum.toLocaleString('es-AR') : 'sin dato'}
      </td>
      <td class="m ${hasRGRL ? 'ok' : 'no'}">${hasRGRL ? '●' : '○'}</td>
      <td class="m ${hasRAR ? 'ok' : 'no'}">${hasRAR ? '●' : '○'}</td>
      <td class="m ${hasVis ? 'ok' : 'no'}">${hasVis ? '●' : '○'}</td>
      <td class="m ${hasInforme ? 'ok' : 'no'}">${hasInforme ? '●' : '○'}</td>
      <td class="m ${hasAgua ? 'ok' : 'no'}">${hasAgua ? '●' : '○'}</td>
      <td class="m ${patCls}">${patDot}</td>
      <td class="m ${ruidoCls}">${ruidoDot}</td>
      <td class="m ${ilumCls}">${ilumDot}</td>
      <td class="m ${hasErgo ? 'ok' : 'no'}">${hasErgo ? '●' : '○'}</td>
      <td class="m ${hasCap ? 'ok' : 'no'}">${hasCap ? '●' : '○'}</td>
      <td class="${ultimaFecha ? '' : 'na'}">${ultimaFecha || 'Sin visitas'}</td>
    `;
    fragment.appendChild(tr);
  });

  tbody.appendChild(fragment);
}
window.renderizarTablaSedesMaqueta = renderizarTablaSedesMaqueta;

/**
 * Obtiene el nombre estandarizado de la carpeta del establecimiento en Drive:
 * Estab_[Nro] - [Nombre Establecimiento]
 */
function obtenerNombreCarpetaEstablecimiento(est) {
  if (!est) return '';
  const cleanNro = est.nroEstab ? `Estab_${est.nroEstab}` : 'Estab_General';
  return `${cleanNro} - ${est.nombreEstablecimiento || 'Sede'}`;
}
window.obtenerNombreCarpetaEstablecimiento = obtenerNombreCarpetaEstablecimiento;

/**
 * Consulta a Google Apps Script para obtener o crear la carpeta institucional
 * de la sede dentro de la carpeta del Organismo (general, no por mes).
 */
async function consultarCarpetaEstablecimientoDrive(est, forzar = false) {
  if (!est || !est.id) return null;
  if (!forzar && AppState.carpetasEstablecimientos[est.id] && AppState.carpetasEstablecimientos[est.id].url) {
    return AppState.carpetasEstablecimientos[est.id];
  }

  const webhookUrl = getWebhookUrl();
  if (!webhookUrl || webhookUrl.includes('TU_WEBHOOK_URL_AQUI')) return null;

  try {
    const url = `${webhookUrl}?action=get_carpeta_establecimiento&organismo=${encodeURIComponent(est.organismo || 'General')}&nombreEstab=${encodeURIComponent(est.nombreEstablecimiento || '')}&nroEstab=${encodeURIComponent(est.nroEstab || '')}`;
    const res = await fetch(url);
    const json = await res.json();
    if (json && json.status === 'success' && json.folderUrl) {
      const data = {
        url: json.folderUrl,
        id: json.folderId || '',
        folderName: json.folderName || obtenerNombreCarpetaEstablecimiento(est),
        orgFolderUrl: json.orgFolderUrl || '',
        orgFolderName: json.orgFolderName || est.organismo
      };
      AppState.carpetasEstablecimientos[est.id] = data;
      guardarCarpetasEstablecimientosLocal();
      actualizarEnlacesCarpetaLateral(est);
      return data;
    }
  } catch(e) {
    console.warn('Aviso al consultar carpeta institucional de la sede:', e);
  }
  return null;
}
window.consultarCarpetaEstablecimientoDrive = consultarCarpetaEstablecimientoDrive;

/**
 * Actualiza los links y botones de la carpeta institucional de la sede en el panel lateral derecho
 */
function actualizarEnlacesCarpetaLateral(est) {
  const container = document.getElementById('side-sede-carpeta-container');
  const rutaEl = document.getElementById('side-sede-carpeta-ruta');
  const btnTop = document.getElementById('side-sede-btn-carpeta-drive');
  const btnBottom = document.getElementById('side-sede-link-carpeta-drive');
  const btnModal = document.getElementById('modal-act-comp-btn-carpeta-drive');
  const btnFicha = document.getElementById('ficha-btn-carpeta-drive');

  if (!est) {
    if (container) container.style.display = 'none';
    if (btnBottom) btnBottom.style.display = 'none';
    if (btnModal) btnModal.style.display = 'none';
    if (btnFicha) btnFicha.style.display = 'none';
    return;
  }

  if (container) container.style.display = 'flex';
  if (btnBottom) btnBottom.style.display = 'flex';
  if (btnModal) btnModal.style.display = 'inline-flex';
  if (btnFicha) btnFicha.style.display = 'inline-flex';

  const folderName = obtenerNombreCarpetaEstablecimiento(est);
  const orgName = est.organismo || 'Organismo';

  if (rutaEl) {
    rutaEl.textContent = `${orgName} / ${folderName}`;
    rutaEl.title = `Carpeta institucional: ${orgName} > ${folderName}`;
  }

  const cached = AppState.carpetasEstablecimientos[est.id];
  const driveUrl = (cached && cached.url) ? cached.url : '';

  if (btnTop) {
    if (driveUrl) {
      btnTop.href = driveUrl;
      btnTop.target = '_blank';
      btnTop.title = `Abrir carpeta en Google Drive: ${folderName}`;
    } else {
      btnTop.href = '#';
      btnTop.removeAttribute('target');
      btnTop.title = `Obtener y abrir carpeta en Google Drive (${folderName})`;
    }
  }

  if (btnBottom) {
    if (driveUrl) {
      btnBottom.href = driveUrl;
      btnBottom.target = '_blank';
      btnBottom.title = `Abrir carpeta de la sede en Google Drive: ${folderName} (dentro de ${orgName})`;
    } else {
      btnBottom.href = '#';
      btnBottom.removeAttribute('target');
      btnBottom.title = `Obtener y abrir carpeta de la sede en Google Drive (${folderName})`;
    }
  }

  if (btnModal) {
    if (driveUrl) {
      btnModal.href = driveUrl;
      btnModal.target = '_blank';
      btnModal.title = `Abrir carpeta en Google Drive: ${folderName}`;
    } else {
      btnModal.href = '#';
      btnModal.removeAttribute('target');
      btnModal.title = `Obtener y abrir carpeta en Google Drive (${folderName})`;
    }
  }

  if (btnFicha) {
    if (driveUrl) {
      btnFicha.href = driveUrl;
      btnFicha.target = '_blank';
      btnFicha.title = `Abrir carpeta en Google Drive: ${folderName}`;
    } else {
      btnFicha.href = '#';
      btnFicha.removeAttribute('target');
      btnFicha.title = `Obtener y abrir carpeta en Google Drive (${folderName})`;
    }
  }
}
window.actualizarEnlacesCarpetaLateral = actualizarEnlacesCarpetaLateral;

/**
 * Abre la carpeta general del establecimiento actual guardada dentro de la carpeta Organismo en Google Drive
 */
async function abrirCarpetaEstablecimientoActual(event) {
  if (event) {
    const targetHref = (event.currentTarget && event.currentTarget.getAttribute('href')) || '';
    if (targetHref && targetHref.startsWith('https://drive.google.com/')) {
      return; // Navegación natural directa
    }
    event.preventDefault();
  }

  const est = AppState.establecimientoSeleccionado;
  if (!est) {
    mostrarToast('Seleccioná una sede primero.');
    return;
  }

  const cached = AppState.carpetasEstablecimientos[est.id];
  if (cached && cached.url) {
    window.open(cached.url, '_blank');
    return;
  }

  const folderName = obtenerNombreCarpetaEstablecimiento(est);
  const orgName = est.organismo || 'Organismo';

  // Abrir ventana temporalmente para evitar que el navegador bloquee el popup tras el await
  const newTab = window.open('', '_blank');
  if (newTab) {
    newTab.document.write(`
      <!DOCTYPE html>
      <html lang="es">
      <head>
        <meta charset="UTF-8">
        <title>Conectando con Google Drive...</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; background: #F0F4F8; color: #1E293B; }
          .card { background: #fff; padding: 32px; border-radius: 4px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); text-align: center; max-width: 440px; border: 1px solid #CBD5E1; }
          .spinner { width: 34px; height: 34px; border: 3px solid #E2E8F0; border-top-color: #0F4C5C; border-radius: 50%; animation: spin 0.8s linear infinite; margin: 0 auto 16px; }
          @keyframes spin { to { transform: rotate(360deg); } }
          h2 { font-size: 17px; margin: 0 0 8px; color: #0F4C5C; }
          p { font-size: 13px; color: #64748B; margin: 4px 0 0; line-height: 1.4; }
          .badge { display: inline-block; background: #E3EDEF; color: #0F4C5C; padding: 4px 8px; border-radius: 3px; font-weight: 600; font-size: 11px; margin-top: 12px; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="spinner"></div>
          <h2>Conectando con Google Drive</h2>
          <p>Localizando la carpeta general de la sede:<br><strong>${escapeHtml(folderName)}</strong></p>
          <div class="badge">${escapeHtml(orgName)} &gt; ${escapeHtml(folderName)}</div>
        </div>
      </body>
      </html>
    `);
  }

  mostrarToast('Conectando con Google Drive...');

  const data = await consultarCarpetaEstablecimientoDrive(est, true);
  if (data && data.url) {
    if (newTab) newTab.location.href = data.url;
    mostrarToast('✓ Carpeta institucional abierta en Drive.');
  } else {
    if (newTab) newTab.close();
    mostrarToast('⚠️ No se pudo obtener la carpeta en Google Drive. Verificá la conexión con el Webhook de Apps Script.');
  }
}
window.abrirCarpetaEstablecimientoActual = abrirCarpetaEstablecimientoActual;

/**
 * Actualiza la ficha de la sede seleccionada en el panel lateral derecho
 */
function actualizarFichaLateralMaqueta(est) {
  const elNom = document.getElementById('side-sede-nombre');
  const elSub = document.getElementById('side-sede-sub');
  const elM2 = document.getElementById('side-sede-m2');
  const elAlerta = document.getElementById('side-sede-alerta');

  if (!est) {
    actualizarEnlacesCarpetaLateral(null);
    if (elNom) elNom.textContent = 'Ninguna sede seleccionada';
    if (elSub) elSub.textContent = 'Seleccioná una sede del listado central';
    if (elM2) elM2.textContent = '-';
    if (elAlerta) elAlerta.style.display = 'none';
    const contTareas = document.getElementById('side-lista-tareas-sede');
    const badgeResumen = document.getElementById('side-tareas-resumen-badge');
    if (contTareas) {
      contTareas.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:12px;">Hacé clic en una sede de la tabla para ver sus tareas y documentos.</div>';
    }
    if (badgeResumen) badgeResumen.textContent = '';
    return;
  }

  actualizarEnlacesCarpetaLateral(est);
  if (!AppState.carpetasEstablecimientos[est.id]?.url) {
    consultarCarpetaEstablecimientoDrive(est).catch(() => {});
  }

  if (elNom) elNom.textContent = est.nombreEstablecimiento || 'Sede sin nombre';

  if (elSub) {
    const nro = est.nroEstab ? String(est.nroEstab).padStart(3, '0') : 'S/N';
    const cuit = est.cuit || '30-67119808-1';
    const org = est.organismo || 'Organismo Provincial';
    const loc = est.localidad || 'Entre Ríos';
    elSub.textContent = `N.º ${nro} · CUIT ${cuit} · ${org} · ${loc}`;
  }

  const supNum = Number(est.superficie);
  if (elM2) {
    elM2.textContent = (supNum > 0) ? `${supNum.toLocaleString('es-AR')} m²` : 'Sin dato';
  }

  // Alerta de mediciones pendientes si supera 1.000 m²
  if (elAlerta) {
    if (supNum >= 1000) {
      const acts = obtenerActividadesDeSede(est);
      const actsTipos = new Set(acts.map(a => normalizarTipoActividad(a.tipoActividad)));
      const faltantes = [];
      if (!actsTipos.has('medicion_pat')) faltantes.push('puesta a tierra');
      if (!actsTipos.has('medicion_ruido')) faltantes.push('ruido');
      if (!actsTipos.has('medicion_iluminacion')) faltantes.push('iluminación');

      if (faltantes.length > 0) {
        elAlerta.style.display = 'block';
        elAlerta.innerHTML = `<strong>Mediciones obligatorias pendientes</strong><br>Supera 1.000 m². Falta ${faltantes.join(', ')}.`;
        elAlerta.style.borderColor = 'var(--alert)';
        elAlerta.style.background = 'var(--alert-bg)';
        elAlerta.style.color = 'var(--text-main)';
      } else {
        elAlerta.style.display = 'block';
        elAlerta.innerHTML = `<strong style="color:var(--primary)">✓ Mediciones al día</strong><br>Cuenta con PAT, Ruido e Iluminación conforme a normativa.`;
        elAlerta.style.borderColor = 'var(--primary)';
        elAlerta.style.background = 'var(--primary-light)';
        elAlerta.style.color = 'var(--primary)';
      }
    } else {
      elAlerta.style.display = 'none';
    }
  }

  // Renderizar listado interactivo de tareas y documentos en la barra lateral
  const contTareas = document.getElementById('side-lista-tareas-sede');
  const badgeResumen = document.getElementById('side-tareas-resumen-badge');

  if (contTareas) {
    contTareas.innerHTML = '';
    const acts = obtenerActividadesDeSede(est);
    const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
    const esFiltroMes = (AppState.filtroMes && AppState.filtroMes !== 'todos');
    const mesFiltroNum = esFiltroMes ? parseInt(AppState.filtroMes, 10) : null;
    const mesFiltroLabel = (esFiltroMes && mesFiltroNum >= 1 && mesFiltroNum <= 12) ? MESES_NOMBRES[mesFiltroNum - 1] : '';

    const categorias = [
      ...Object.values(CATALOGO_ACTIVIDADES),
      ...AppState.customActivities.map(custom => ({
        id: custom.id,
        codigo: sanitizeText(custom.nombre).toUpperCase(),
        nombre: custom.nombre,
        subtitulo: custom.subtitulo || 'Actividad adicional personalizada',
        icono: '📌',
        color: '#475569',
        permiteMultiples: true
      }))
    ];

    let completadasCount = 0;

    categorias.forEach(cat => {
      const catNorm = normalizarTipoActividad(cat.id);
      const registros = acts.filter(a => {
        return normalizarTipoActividad(a.tipoActividad) === catNorm || a.tipoActividad === cat.id;
      });

      // Ordenar de más antiguo a más reciente (el último elemento siempre será el de FECHA MÁS NUEVA)
      registros.sort((a, b) => {
        const isoA = convertirDdmmaaaAIso(a.fechaActividad || a.fecha || '') || '1970-01-01';
        const isoB = convertirDdmmaaaAIso(b.fechaActividad || b.fecha || '') || '1970-01-01';
        if (isoA !== isoB) return isoA.localeCompare(isoB);
        return String(a.id || '').localeCompare(String(b.id || ''));
      });

      const tieneRegistros = registros.length > 0;
      const ultimoHistorico = tieneRegistros ? registros[registros.length - 1] : null;

      // Evaluar registros específicos del mes filtrado si hay un filtro de mes activo
      const registrosEnMes = esFiltroMes ? registros.filter(a => {
        if (!a || !a.fechaActividad) return false;
        if (anioFiltro !== 'todos') {
          const aAnio = extraerAnioDeFecha(a.fechaActividad);
          if (aAnio && aAnio !== anioFiltro) return false;
        }
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        return mInfo && mInfo.mes === mesFiltroNum;
      }) : registros;

      const tieneEnMes = registrosEnMes.length > 0;
      const ultimoEnMes = tieneEnMes ? registrosEnMes[registrosEnMes.length - 1] : null;

      // Registro representativo a mostrar
      const registroMostrar = esFiltroMes ? (tieneEnMes ? ultimoEnMes : ultimoHistorico) : ultimoHistorico;

      // URL de archivo DIRECTO y REAL (NUNCA carpeta mensual)
      const tieneArchivoReal = Boolean(registroMostrar && registroMostrar.fileUrl && String(registroMostrar.fileUrl).trim().startsWith('http'));
      const docUrl = tieneArchivoReal ? String(registroMostrar.fileUrl).trim() : '';

      let estadoTexto = 'Pendiente';
      let estadoBadgeStyle = 'background:#F0F1EE;color:#5B6670;border:1px solid #D5D8D3;';
      let estadoIcon = '<i class="fa-regular fa-clock"></i>';
      let cardBorderLeft = '3px solid #B9BEB8';

      if (esFiltroMes) {
        if (tieneEnMes) {
          completadasCount++;
          cardBorderLeft = '3px solid #0F4C5C';
          if (cat.id === 'muestra_agua') {
            const tieneAnalisis = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'analisis_agua');
            if (tieneAnalisis) {
              estadoTexto = 'Completo (en mes)';
              estadoBadgeStyle = 'background:#E3EDEF;color:#0F4C5C;border:1px solid #C9D6DA;';
              estadoIcon = '<i class="fa-solid fa-circle-check"></i>';
            } else {
              estadoTexto = 'En Análisis';
              estadoBadgeStyle = 'background:#FBEFE6;color:#A8470A;border:1px solid #EED4C2;';
              estadoIcon = '<i class="fa-solid fa-hourglass-half"></i>';
              cardBorderLeft = '3px solid #A8470A';
            }
          } else if (ultimoEnMes.estadoActividad === 'No Apto' || ultimoEnMes.estadoActividad === 'Vencido') {
            estadoTexto = ultimoEnMes.estadoActividad;
            estadoBadgeStyle = 'background:#FBEFE6;color:#A8470A;border:1px solid #EED4C2;';
            estadoIcon = '<i class="fa-solid fa-triangle-exclamation"></i>';
            cardBorderLeft = '3px solid #A8470A';
          } else {
            estadoTexto = ultimoEnMes.estadoActividad || 'Realizado en mes';
            estadoBadgeStyle = 'background:#E3EDEF;color:#0F4C5C;border:1px solid #C9D6DA;';
            estadoIcon = '<i class="fa-solid fa-circle-check"></i>';
          }
        } else {
          // No se realizó en el mes filtrado
          estadoTexto = `Sin reg. en ${mesFiltroLabel || 'mes'}`;
          estadoBadgeStyle = 'background:#F8FAFC;color:#64748B;border:1px solid #CBD5E1;';
          estadoIcon = '<i class="fa-regular fa-circle-xmark"></i>';
          cardBorderLeft = '3px solid #CBD5E1';
        }
      } else {
        // Todo el año / sin filtro de mes
        if (tieneRegistros) {
          completadasCount++;
          cardBorderLeft = '3px solid #0F4C5C';
          if (cat.id === 'muestra_agua') {
            const tieneAnalisis = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'analisis_agua');
            if (tieneAnalisis) {
              estadoTexto = 'Completo';
              estadoBadgeStyle = 'background:#E3EDEF;color:#0F4C5C;border:1px solid #C9D6DA;';
              estadoIcon = '<i class="fa-solid fa-circle-check"></i>';
            } else {
              estadoTexto = 'En Análisis';
              estadoBadgeStyle = 'background:#FBEFE6;color:#A8470A;border:1px solid #EED4C2;';
              estadoIcon = '<i class="fa-solid fa-hourglass-half"></i>';
              cardBorderLeft = '3px solid #A8470A';
            }
          } else if (ultimoHistorico.estadoActividad === 'No Apto' || ultimoHistorico.estadoActividad === 'Vencido') {
            estadoTexto = ultimoHistorico.estadoActividad;
            estadoBadgeStyle = 'background:#FBEFE6;color:#A8470A;border:1px solid #EED4C2;';
            estadoIcon = '<i class="fa-solid fa-triangle-exclamation"></i>';
            cardBorderLeft = '3px solid #A8470A';
          } else {
            estadoTexto = ultimoHistorico.estadoActividad || 'Realizado';
            estadoBadgeStyle = 'background:#E3EDEF;color:#0F4C5C;border:1px solid #C9D6DA;';
            estadoIcon = '<i class="fa-solid fa-circle-check"></i>';
          }
        } else if (cat.id === 'confeccion_rgrl' && est.data) {
          completadasCount++;
          estadoTexto = 'Cargado';
          estadoBadgeStyle = 'background:#E3EDEF;color:#0F4C5C;border:1px solid #C9D6DA;';
          estadoIcon = '<i class="fa-solid fa-circle-check"></i>';
          cardBorderLeft = '3px solid #0F4C5C';
        }
      }

      const card = document.createElement('div');
      card.style.cssText = `background:#fff;border:1px solid var(--border-table);border-left:${cardBorderLeft};padding:9px 11px;border-radius:2px;display:flex;flex-direction:column;gap:5px;transition:background 0.15s ease;`;

      // Header: Nombre y Badge
      const headerDiv = document.createElement('div');
      headerDiv.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;gap:6px;';
      headerDiv.innerHTML = `
        <div style="font-weight:600;font-size:12px;color:var(--text-main);line-height:1.3;display:flex;align-items:center;gap:5px;">
          <span style="font-size:13px;">${cat.icono || '📋'}</span>
          <span>${escapeHtml(cat.nombre)}</span>
        </div>
        <span style="font-size:10px;font-weight:600;padding:1px 6px;border-radius:2px;display:inline-flex;align-items:center;gap:3px;white-space:nowrap;${estadoBadgeStyle}">
          ${estadoIcon} ${escapeHtml(estadoTexto)}
        </span>
      `;
      card.appendChild(headerDiv);

      // Metadatos: Fecha, preventor y archivo
      if (registroMostrar) {
        const metaDiv = document.createElement('div');
        metaDiv.style.cssText = 'font-size:11px;color:var(--text-muted);display:flex;flex-direction:column;gap:2px;';

        const fechaFmt = registroMostrar.fechaActividad ? formatearFechaDdmmaaa(registroMostrar.fechaActividad) : 'S/F';
        const prevTxt = registroMostrar.preventor ? ` · <span title="${escapeHtml(registroMostrar.preventor)}">${escapeHtml(registroMostrar.preventor)}</span>` : '';

        let fechaPrefijo = '';
        if (esFiltroMes) {
          if (tieneEnMes) {
            fechaPrefijo = '<span style="color:#0F4C5C;font-weight:700;"><i class="fa-solid fa-calendar-check" style="margin-right:3px;"></i>En mes:</span> ';
          } else {
            fechaPrefijo = '<span style="color:#64748B;"><i class="fa-solid fa-clock-rotate-left" style="margin-right:3px;"></i>Histórico archivado:</span> ';
          }
        } else {
          fechaPrefijo = '<i class="fa-regular fa-calendar" style="margin-right:3px;"></i>';
        }

        let fileLine = '';
        if (registroMostrar.fileName) {
          const fileClickAction = tieneArchivoReal 
            ? `href="${docUrl}" target="_blank"` 
            : `href="javascript:void(0)" onclick="abrirModalDocumentosActividad('${cat.id}'); return false;"`;
          const fileIconColor = tieneArchivoReal ? 'var(--alert)' : '#94A3B8';
          const fileHelpTitle = tieneArchivoReal ? 'Ver documento en Google Drive' : 'Sin enlace directo a archivo PDF';

          fileLine = `
            <div style="margin-top:2px;">
              <a ${fileClickAction} class="m" style="font-size:11px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:4px;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(registroMostrar.fileName)} (${fileHelpTitle})">
                <i class="fa-solid fa-file-pdf" style="color:${fileIconColor};flex-shrink:0;"></i>
                <span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(registroMostrar.fileName)}</span>
                ${!tieneArchivoReal ? '<span style="font-size:9.5px;color:#94A3B8;font-style:italic;">(sin archivo)</span>' : ''}
              </a>
            </div>
          `;
        }

        metaDiv.innerHTML = `
          <div>${fechaPrefijo}<strong class="m">${fechaFmt}</strong>${prevTxt}</div>
          ${fileLine}
        `;
        card.appendChild(metaDiv);
      }

      // Barra de Acciones: [Abrir ↗], [Historial], [+ Subir], [Checklist]
      const actionsDiv = document.createElement('div');
      actionsDiv.style.cssText = 'display:flex;align-items:center;gap:5px;margin-top:2px;flex-wrap:wrap;';

      let btnsHtml = '';
      if (tieneArchivoReal && (!esFiltroMes || tieneEnMes)) {
        btnsHtml += `
          <a href="${docUrl}" target="_blank" class="btn-side-doc" style="background:#0F4C5C;color:#fff;padding:3px 8px;border-radius:2px;font-size:11px;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:4px;" title="Abrir documento en Google Drive">
            <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9px;"></i> Abrir ↗
          </a>
        `;
      }

      if (tieneRegistros) {
        btnsHtml += `
          <button type="button" onclick="abrirModalDocumentosActividad('${cat.id}')" style="background:#fff;border:1px solid var(--border-control);color:var(--text-main);padding:3px 7px;border-radius:2px;font-size:11px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Ver todos los documentos subidos para esta tarea">
            <i class="fa-solid fa-clock-rotate-left" style="font-size:9px;"></i> Historial (${registros.length})
          </button>
        `;
      }

      if (cat.esChecklist) {
        btnsHtml += `
          <button type="button" onclick="abrirChecklistRGRL('${est.id}')" style="background:#fff;border:1px solid var(--border-control);color:var(--primary);padding:3px 7px;border-radius:2px;font-size:11px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" title="Abrir relevamiento interactivo RGRL Dec. 351/79">
            <i class="fa-solid fa-clipboard-check" style="font-size:10px;"></i> Formulario
          </button>
        `;
      }

      btnsHtml += `
        <button type="button" onclick="abrirModalRegistrarActividad('${cat.id}')" style="background:#fff;border:1px solid var(--border-control);color:var(--text-main);padding:3px 7px;border-radius:2px;font-size:11px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;margin-left:auto;" title="Subir documento para esta actividad">
          <i class="fa-solid fa-plus" style="font-size:9px;"></i> Subir
        </button>
      `;

      actionsDiv.innerHTML = btnsHtml;
      card.appendChild(actionsDiv);

      contTareas.appendChild(card);
    });

    if (badgeResumen) {
      badgeResumen.textContent = `${completadasCount} de ${categorias.length} al día`;
    }
  }

  // Asignar ID para la subida lateral y reflejarlo en el botón
  window.fastEstIdActual = est.id;
  const btnSubidaLatTxt = document.getElementById('btn-lateral-subida-masiva-txt');
  if (btnSubidaLatTxt) {
    const nroTxt = est.nroEstab ? `#${String(est.nroEstab).padStart(3, '0')}` : `#${est.id}`;
    btnSubidaLatTxt.textContent = `Subida Masiva a ${nroTxt}`;
  }
}
window.actualizarFichaLateralMaqueta = actualizarFichaLateralMaqueta;

/**
 * Calcula dinámicamente y actualiza los 4 KPIs superiores de avance del plan
 */
function actualizarKPIsPlanMaqueta() {
  actualizarBarraAvanceTiempoCiclo();
  const allEsts = Object.values(AppState.establecimientos);
  const totalSedesUniverso = allEsts.length || 452;
  const metaSedesAcordadas = PLAN_HYS_CONFIG.META_SEDES_ANUAL || 370;
  const metaVisitasAnual = PLAN_HYS_CONFIG.META_VISITAS_ANUAL || 1000;

  const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
  const mesFiltro = AppState.filtroMes || 'todos';

  let sedesVisitadas = 0;
  let totalVisitasEjecutadas = 0;
  let sedesSup1000Total = 0;
  let sedesSup1000ConMed = 0;
  let sedesSinSup = 0;

  // Determinar mes a evaluar en Card 3 (Cadencia mensual)
  const ahora = new Date();
  let mesEvaluadoNum = (ahora.getMonth() + 1);
  let labelMesEvaluado = MESES_NOMBRES[mesEvaluadoNum - 1] || 'Mes actual';

  if (mesFiltro && mesFiltro !== 'todos') {
    mesEvaluadoNum = parseInt(mesFiltro, 10);
    labelMesEvaluado = MESES_NOMBRES[mesEvaluadoNum - 1] || 'Mes';
  } else {
    // Si es 'todos', buscar si hay meses con actividades registradas para mostrar el más representativo
    const mesesConVisitas = {};
    allEsts.forEach(est => {
      const acts = obtenerActividadesDeSede(est);
      acts.forEach(a => {
        if (!a || !a.fechaActividad) return;
        if (anioFiltro !== 'todos') {
          const aAnio = extraerAnioDeFecha(a.fechaActividad);
          if (aAnio && aAnio !== anioFiltro) return;
        }
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        if (mInfo && mInfo.mes) mesesConVisitas[mInfo.mes] = (mesesConVisitas[mInfo.mes] || 0) + 1;
      });
    });
    const mesesKeys = Object.keys(mesesConVisitas).map(Number).sort((a,b)=>b-a);
    if (mesesKeys.length > 0) {
      mesEvaluadoNum = mesesKeys[0];
      labelMesEvaluado = `${MESES_NOMBRES[mesEvaluadoNum - 1]}`;
    }
  }

  let sedesMesEvaluado = 0;
  let totalCvMesEvaluado = 0;

  let totalCvSubidas = 0;
  let chartDonutSedesPrinInstance = null;
  let chartDonutVisitasPrinInstance = null;

  let sedesConRgrl = 0;
  let sedesConRar = 0;
  let sedesConSvcc = 0;

  allEsts.forEach(est => {
    const acts = obtenerActividadesDeSede(est);
    // Filtrar actividades por año evaluado
    const actsAnio = acts.filter(a => {
      if (anioFiltro === 'todos') return true;
      const anioAct = extraerAnioDeFecha(a.fechaActividad);
      return !anioAct || anioAct === anioFiltro;
    });

    const hasActs = actsAnio.length > 0 || (anioFiltro === 'todos' ? !!est.data : (est.data && (!est.fecha || extraerAnioDeFecha(est.fecha) === anioFiltro)));
    if (hasActs) sedesVisitadas++;

    totalVisitasEjecutadas += actsAnio.length;

    // Contar EXCLUSIVAMENTE Constancias de Visita (CV) subidas para la meta 1.000
    actsAnio.forEach(a => {
      if (normalizarTipoActividad(a.tipoActividad) === 'constancia_visita') {
        totalCvSubidas++;
      }
    });

    // Relevamientos Normativos SRT (RGRL, RAR sin expuestos, SVCC)
    const hasRgrl = actsAnio.some(a => normalizarTipoActividad(a.tipoActividad) === 'confeccion_rgrl') || (est.rgrl && String(est.rgrl).toUpperCase() !== 'NO') || !!est.checklistRealizado;
    const hasRar = actsAnio.some(a => normalizarTipoActividad(a.tipoActividad) === 'confeccion_rar') || (est.rar && String(est.rar).toUpperCase() !== 'NO');
    const hasSvcc = actsAnio.some(a => normalizarTipoActividad(a.tipoActividad) === 'vigilancia_svcc') || (est.svcc && String(est.svcc).toUpperCase() !== 'NO') || (est.cancerigenos && String(est.cancerigenos).toUpperCase() !== 'NO');

    if (hasRgrl) sedesConRgrl++;
    if (hasRar) sedesConRar++;
    if (hasSvcc) sedesConSvcc++;

    // Sedes intervenidas en el mes evaluado (mes y año estricto)
    const visitsInMonth = actsAnio.filter(a => {
      if (!a || !a.fechaActividad) return false;
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      return mInfo && mInfo.mes === mesEvaluadoNum;
    });
    if (visitsInMonth.length > 0) sedesMesEvaluado++;

    // Contar CV específicas del mes evaluado
    visitsInMonth.forEach(a => {
      if (normalizarTipoActividad(a.tipoActividad) === 'constancia_visita') {
        totalCvMesEvaluado++;
      }
    });

    // Superficie
    const supNum = Number(est.superficie);
    if (!supNum || supNum <= 0) {
      sedesSinSup++;
    } else if (supNum >= 1000) {
      sedesSup1000Total++;
      const actsTipos = new Set(actsAnio.map(a => normalizarTipoActividad(a.tipoActividad)));
      if ((actsTipos.has('medicion_pat') && actsTipos.has('medicion_ruido') && actsTipos.has('medicion_iluminacion')) || actsTipos.has('carga_fuego')) {
        sedesSup1000ConMed++;
      }
    }
  });

  const esFiltroMesEspecifico = (mesFiltro && mesFiltro !== 'todos');
  const metaSedesDisplay = esFiltroMesEspecifico ? 30 : metaSedesAcordadas;
  const metaVisitasDisplay = esFiltroMesEspecifico ? 83 : metaVisitasAnual;

  const displayVisitadas = esFiltroMesEspecifico ? sedesMesEvaluado : sedesVisitadas;
  const displayTotalCv = esFiltroMesEspecifico ? totalCvMesEvaluado : totalCvSubidas;

  const pctCobertura = ((displayVisitadas / metaSedesDisplay) * 100).toFixed(1);
  const residualSedes = Math.max(0, metaSedesDisplay - displayVisitadas);

  const pctVisitas = ((displayTotalCv / metaVisitasDisplay) * 100).toFixed(1);
  const residualVisitas = Math.max(0, metaVisitasDisplay - displayTotalCv);

  // 1. CARD 1: SEDES OBJETIVO (META 370 ANUAL / 30 MENSUAL)
  const elCobNum = document.getElementById('kpi-cobertura-num');
  if (elCobNum) elCobNum.textContent = displayVisitadas;
  const elCobPct = document.getElementById('kpi-cobertura-pct');
  if (elCobPct) elCobPct.textContent = `${pctCobertura}%`;
  const elCobBar = document.getElementById('kpi-cobertura-bar');
  if (elCobBar) elCobBar.style.width = `${Math.min(100, pctCobertura)}%`;
  const elCobRes = document.getElementById('kpi-cobertura-residual');
  if (elCobRes) elCobRes.textContent = `${residualSedes} sedes`;
  const elCobSub = document.getElementById('kpi-cobertura-sub');
  if (elCobSub) {
    elCobSub.innerHTML = esFiltroMesEspecifico ?
      `Meta mensual: 25-30 sedes (${labelMesEvaluado}) · Saldo: <strong>${residualSedes} sedes</strong>` :
      `Residual acordado: <strong>${residualSedes} sedes</strong>`;
  }
  const elCobTxt = document.getElementById('kpi-cobertura-txt');
  if (elCobTxt) elCobTxt.innerHTML = `${displayVisitadas} <span style="font-size:15px;font-weight:400;color:var(--text-muted)">de ${metaSedesDisplay} ${esFiltroMesEspecifico ? 'del mes' : 'acordadas'}</span>`;

  // 2. CARD 2: GRÁFICO DE ANILLO DE SEDES EN VISTA PRINCIPAL
  const canvasSedesPrin = document.getElementById('chartDonutSedesPrincipal');
  if (canvasSedesPrin && window.Chart) {
    if (window._chartDonutSedesPrinInstance) window._chartDonutSedesPrinInstance.destroy();
    const ctx = canvasSedesPrin.getContext('2d');
    window._chartDonutSedesPrinInstance = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: [esFiltroMesEspecifico ? `Sedes en ${labelMesEvaluado}` : 'Sedes Visitadas', 'Sedes Pendientes'],
        datasets: [{
          data: [displayVisitadas, residualSedes],
          backgroundColor: ['#0F4C5C', '#E2E8F0'],
          borderWidth: 0,
          hoverOffset: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        cutout: '72%'
      }
    });
    const elPctSedesP = document.getElementById('donut-sedes-prin-pct');
    if (elPctSedesP) elPctSedesP.textContent = `${pctCobertura}%`;
    const elVisP = document.getElementById('lbl-donut-prin-vis');
    if (elVisP) elVisP.textContent = displayVisitadas;
    const elPendP = document.getElementById('lbl-donut-prin-pend');
    if (elPendP) elPendP.textContent = residualSedes;
  }

  // 3. CARD 3: STOCK VISITAS ESTIMADAS (META 1.000 ANUAL / ~83 MENSUAL) - SOLO CV SUBIDAS
  const elVisNum = document.getElementById('kpi-visitas-stock-num');
  if (elVisNum) elVisNum.textContent = displayTotalCv;
  const elVisPct = document.getElementById('kpi-visitas-stock-pct');
  if (elVisPct) elVisPct.textContent = `${pctVisitas}%`;
  const elVisBar = document.getElementById('kpi-visitas-stock-bar');
  if (elVisBar) elVisBar.style.width = `${Math.min(100, pctVisitas)}%`;
  const elVisRes = document.getElementById('kpi-visitas-stock-residual');
  if (elVisRes) elVisRes.textContent = `${residualVisitas} visitas`;
  const elVisSub = document.getElementById('kpi-visitas-stock-sub');
  if (elVisSub) {
    elVisSub.innerHTML = esFiltroMesEspecifico ?
      `Meta mensual: ~83 CV (${labelMesEvaluado}) · Saldo: <strong>${residualVisitas} visitas</strong>` :
      `Cupo Anual: 1.000 CV · Saldo: <strong>${residualVisitas} visitas</strong>`;
  }

  // 4. CARD 4: GRÁFICO DE ANILLO DE VISITAS EN VISTA PRINCIPAL
  const canvasVisitasPrin = document.getElementById('chartDonutVisitasPrincipal');
  if (canvasVisitasPrin && window.Chart) {
    if (window._chartDonutVisitasPrinInstance) window._chartDonutVisitasPrinInstance.destroy();
    const ctx = canvasVisitasPrin.getContext('2d');
    window._chartDonutVisitasPrinInstance = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: [esFiltroMesEspecifico ? `CV en ${labelMesEvaluado}` : 'CV Subidas', 'Visitas Disponibles'],
        datasets: [{
          data: [displayTotalCv, residualVisitas],
          backgroundColor: ['#0284c7', '#E2E8F0'],
          borderWidth: 0,
          hoverOffset: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        cutout: '72%'
      }
    });
    const elPctVisP = document.getElementById('donut-visitas-prin-pct');
    if (elPctVisP) elPctVisP.textContent = `${pctVisitas}%`;
    const elCvP = document.getElementById('lbl-donut-prin-cv-sub');
    if (elCvP) elCvP.textContent = displayTotalCv;
    const elDispP = document.getElementById('lbl-donut-prin-cv-disp');
    if (elDispP) elDispP.textContent = residualVisitas;
  }

  // 5. CARD 5: CUMPLIMIENTO RGRL (SRT)
  const elMainRgrlNum = document.getElementById('kpi-main-rgrl-num');
  const elMainRgrlTot = document.getElementById('kpi-main-rgrl-tot');
  const elMainRgrlPct = document.getElementById('kpi-main-rgrl-pct');
  const elMainRgrlBar = document.getElementById('kpi-main-rgrl-bar');
  const elMainRgrlRes = document.getElementById('kpi-main-rgrl-res');

  const pctMainRgrl = ((sedesConRgrl / metaSedesDisplay) * 100).toFixed(1);
  const resMainRgrl = Math.max(0, metaSedesDisplay - sedesConRgrl);
  if (elMainRgrlNum) elMainRgrlNum.textContent = sedesConRgrl;
  if (elMainRgrlTot) elMainRgrlTot.textContent = metaSedesDisplay;
  if (elMainRgrlPct) elMainRgrlPct.textContent = `${pctMainRgrl}%`;
  if (elMainRgrlBar) elMainRgrlBar.style.width = `${Math.min(100, pctMainRgrl)}%`;
  if (elMainRgrlRes) elMainRgrlRes.textContent = `${resMainRgrl} sedes`;

  // 6. CARD 6: RELEVAMIENTO RAR (SIN EXPUESTOS)
  const elMainRarNum = document.getElementById('kpi-main-rar-num');
  const elMainRarTot = document.getElementById('kpi-main-rar-tot');
  const elMainRarPct = document.getElementById('kpi-main-rar-pct');
  const elMainRarBar = document.getElementById('kpi-main-rar-bar');

  const pctMainRar = ((sedesConRar / metaSedesDisplay) * 100).toFixed(1);
  if (elMainRarNum) elMainRarNum.textContent = sedesConRar;
  if (elMainRarTot) elMainRarTot.textContent = metaSedesDisplay;
  if (elMainRarPct) elMainRarPct.textContent = `${pctMainRar}%`;
  if (elMainRarBar) elMainRarBar.style.width = `${Math.min(100, pctMainRar)}%`;

  // 7. CARD 7: VIGILANCIA CANCERÍGENOS SVCC
  const elMainSvccNum = document.getElementById('kpi-main-svcc-num');
  const elMainSvccPct = document.getElementById('kpi-main-svcc-pct');
  const elMainSvccBar = document.getElementById('kpi-main-svcc-bar');

  const pctMainSvcc = ((sedesConSvcc / metaSedesDisplay) * 100).toFixed(1);
  if (elMainSvccNum) elMainSvccNum.textContent = sedesConSvcc;
  if (elMainSvccPct) elMainSvccPct.textContent = `${pctMainSvcc}%`;
  if (elMainSvccBar) elMainSvccBar.style.width = `${Math.min(100, pctMainSvcc)}%`;

  actualizarChipSedesConGestion();
}
window.actualizarKPIsPlanMaqueta = actualizarKPIsPlanMaqueta;

/**
 * Configuración del uploader Drag & Drop en el panel lateral derecho
 */
let archivosDetectadosLateral = [];

function configurarDropzoneLateral() {
  const dropzone = document.getElementById('side-dropzone');
  const fileInput = document.getElementById('side-file-input');
  if (!dropzone || dropzone.getAttribute('data-dnd-init')) return;
  dropzone.setAttribute('data-dnd-init', 'true');

  dropzone.addEventListener('click', (e) => {
    if (e.target !== fileInput && fileInput) fileInput.click();
  });

  ['dragenter', 'dragover'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.style.borderColor = 'var(--primary)';
      dropzone.style.background = 'var(--primary-light)';
    }, false);
  });

  ['dragleave', 'drop'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.style.borderColor = '#8A949C';
      dropzone.style.background = '#fff';
    }, false);
  });

  dropzone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const files = dt ? dt.files : null;
    if (files && files.length > 0) {
      manejarArchivosDropzoneLateral(files);
    }
  }, false);

  if (fileInput) {
    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files.length > 0) {
        manejarArchivosDropzoneLateral(fileInput.files);
      }
    });
  }
}
window.configurarDropzoneLateral = configurarDropzoneLateral;

/**
 * Extrae y formatea una fecha encontrada en texto (DD/MM/AAAA)
 */
function extraerFechaTexto(texto) {
  if (!texto) return null;
  const f = buscarFechasEnTexto(texto);
  return f ? formatearFechaDdmmaaa(f) : null;
}
window.extraerFechaTexto = extraerFechaTexto;

/**
 * Procesa los archivos arrastrados con OCR y extrae fecha y tipo de documento
 */
function manejarArchivosDropzoneLateral(files) {
  if (!files || files.length === 0) return;
  const est = AppState.establecimientoSeleccionado;
  if (!est) {
    mostrarToast('Seleccioná primero un establecimiento para asociar los documentos.');
    return;
  }

  const container = document.getElementById('side-detected-container');
  const listEl = document.getElementById('side-detected-list');
  const headerEl = document.getElementById('side-detected-header');

  if (container) container.style.display = 'block';
  if (listEl) {
    listEl.innerHTML = '<div style="padding:10px 0;font-size:12px;color:var(--primary);"><i class="fa-solid fa-spinner fa-spin" style="margin-right:6px;"></i> Analizando archivos con OCR...</div>';
  }

  archivosDetectadosLateral = [];
  const fileArray = Array.from(files);
  let procesados = 0;

  fileArray.forEach((file) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      let base64Data = '';
      let ocrTexto = '';
      let fechaDetectada = '';
      let tipoDetectado = '';

      try {
        const resStr = e.target.result || '';
        base64Data = (resStr.includes(',') ? resStr.split(',')[1] : resStr).trim().replace(/\s+/g, '');

        if (file.type === 'application/pdf' && window.pdfjsLib) {
          try {
            const rawBytes = atob(base64Data);
            const loadingTask = pdfjsLib.getDocument({ data: rawBytes });
            const pdfDoc = await loadingTask.promise;
            const maxPages = Math.min(pdfDoc.numPages, 3);
            for (let p = 1; p <= maxPages; p++) {
              const page = await pdfDoc.getPage(p);
              const textContent = await page.getTextContent();
              ocrTexto += ' ' + textContent.items.map(it => it.str).join(' ');
            }
          } catch(errPdf) {
            console.warn('Extracción PDF lateral:', errPdf);
          }
        }

        // 1. Extraer fecha automáticamente
        const fDetectada = buscarFechasEnTexto(ocrTexto) || (extraerFechaDeArchivo(file, base64Data)?.fecha);
        fechaDetectada = fDetectada ? formatearFechaDdmmaaa(fDetectada) : (extraerFechaTexto(ocrTexto) || formatearFechaDdmmaaa(new Date()));

        // 2. Determinar tipo de documento con el clasificador inteligente OCR
        tipoDetectado = determinarTipoDocumentoTexto(ocrTexto, file.name);

        archivosDetectadosLateral.push({
          file: file,
          base64: base64Data,
          mime: file.type || 'application/pdf',
          name: file.name,
          tipoActividad: tipoDetectado,
          fecha: fechaDetectada,
          estId: est.id
        });
      } catch (errGen) {
        console.error('Error procesando archivo lateral:', file.name, errGen);
      } finally {
        procesados++;
        if (procesados === fileArray.length) {
          renderizarListaDetectadosLateral();
        }
      }
    };

    reader.onerror = () => {
      procesados++;
      if (procesados === fileArray.length) {
        renderizarListaDetectadosLateral();
      }
    };

    reader.readAsDataURL(file);
  });
}
window.manejarArchivosDropzoneLateral = manejarArchivosDropzoneLateral;

/**
 * Renderiza la lista de archivos detectados en el panel lateral
 */
function renderizarListaDetectadosLateral() {
  const listEl = document.getElementById('side-detected-list');
  const headerEl = document.getElementById('side-detected-header');
  const previewNombresEl = document.getElementById('side-detected-preview-nombres');
  const btnGuardar = document.getElementById('side-btn-guardar-drive');
  const est = AppState.establecimientoSeleccionado;

  if (!listEl) return;
  if (headerEl) headerEl.textContent = `Detectado (${archivosDetectadosLateral.length}) · revisá antes de guardar`;
  listEl.innerHTML = '';

  let previewNombresHtml = '';

  archivosDetectadosLateral.forEach((item, idx) => {
    const cat = CATALOGO_ACTIVIDADES[item.tipoActividad] || { nombre: item.tipoActividad, codigo: 'DOC' };
    const estCode = est && est.nroEstab ? String(est.nroEstab).padStart(3, '0') : '000';
    const orgPrefix = typeof obtenerAbreviaturaOrganismo === 'function' ? obtenerAbreviaturaOrganismo(est ? est.organismo : '') : 'ORG';
    const fechaClean = item.fecha ? item.fecha.replace(/[\/\-]/g, '') : '20261014';
    const stdName = `${orgPrefix}_${estCode}_${cat.codigo}_${fechaClean}.pdf`;

    previewNombresHtml += `${stdName}<br>`;

    const div = document.createElement('div');
    div.style.cssText = 'padding:10px;border-bottom:1px solid var(--border-table);background:#fff;border-radius:2px;margin-bottom:6px;';
    div.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;">
        <div style="font-weight:600;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;" title="${escapeHtml(item.name)}">
          <i class="fa-solid fa-file-pdf" style="color:#A8470A;margin-right:4px;"></i>${escapeHtml(item.name)}
        </div>
        <span style="font-size:10px;color:#6B21A8;background:#FAF5FF;border:1px solid #D8B4FE;padding:1px 6px;border-radius:10px;font-weight:600;flex-shrink:0;">
          <i class="fa-solid fa-wand-magic-sparkles"></i> OCR
        </span>
      </div>
      <div style="display:grid;grid-template-columns:1fr 105px;gap:6px;">
        <div>
          <label style="font-size:10px;font-weight:600;color:var(--text-muted);display:block;margin-bottom:2px;">Formulario (Desplegable):</label>
          <select class="input-clean" style="font-size:11px;padding:3px 6px;width:100%;font-weight:600;" onchange="cambiarTipoDetectadoLateral(${idx}, this.value)">
            ${generarOpcionesActividades(item.tipoActividad)}
          </select>
        </div>
        <div>
          <label style="font-size:10px;font-weight:600;color:var(--text-muted);display:block;margin-bottom:2px;">Fecha:</label>
          <input type="text" class="input-clean" style="font-size:11px;padding:3px 6px;width:100%;text-align:center;font-weight:600;" value="${item.fecha}" placeholder="DD/MM/AAAA" onchange="cambiarFechaDetectadoLateral(${idx}, this.value)">
        </div>
      </div>
    `;
    listEl.appendChild(div);
  });

  if (previewNombresEl) {
    previewNombresEl.innerHTML = previewNombresHtml;
  }

  if (btnGuardar) {
    btnGuardar.innerHTML = `<i class="fa-solid fa-cloud-arrow-up"></i> Guardar ${archivosDetectadosLateral.length} documento${archivosDetectadosLateral.length > 1 ? 's' : ''} en Drive`;
    btnGuardar.onclick = guardarDocumentosDetectadosLateral;
  }
}

function cambiarTipoDetectadoLateral(idx, nuevoTipo) {
  if (archivosDetectadosLateral[idx]) {
    archivosDetectadosLateral[idx].tipoActividad = nuevoTipo;
    renderizarListaDetectadosLateral();
  }
}
window.cambiarTipoDetectadoLateral = cambiarTipoDetectadoLateral;

function cambiarFechaDetectadoLateral(idx, nuevaFecha) {
  if (archivosDetectadosLateral[idx]) {
    archivosDetectadosLateral[idx].fecha = nuevaFecha;
    renderizarListaDetectadosLateral();
  }
}
window.cambiarFechaDetectadoLateral = cambiarFechaDetectadoLateral;

function corregirItemDetectadoLateral(idx) {
  const item = archivosDetectadosLateral[idx];
  if (!item) return;
  const nuevaFecha = prompt('Ingresá la fecha correcta (DD/MM/AAAA):', item.fecha || '');
  if (nuevaFecha && nuevaFecha.trim()) {
    item.fecha = nuevaFecha.trim();
  }
  renderizarListaDetectadosLateral();
}
window.corregirItemDetectadoLateral = corregirItemDetectadoLateral;

/**
 * Guarda y registra un documento cargado desde el panel lateral
 */
async function guardarActividadConArchivo(estId, tipoActividad, fecha, originalFileName, base64, mimeType) {
  const est = AppState.establecimientos[estId] || AppState.establecimientoSeleccionado;
  if (!est) {
    console.warn('No se encontró el establecimiento para guardar actividad:', estId);
    return;
  }

  const tipoNorm = normalizarTipoActividad(tipoActividad);
  const actInfo = CATALOGO_ACTIVIDADES[tipoNorm] || CATALOGO_ACTIVIDADES[tipoActividad] || { codigo: 'DOC' };
  const ext = (originalFileName && originalFileName.includes('.')) ? originalFileName.split('.').pop() : 'pdf';
  const codedFileName = generarCodigoArchivo(est.organismo, est.nroEstab, tipoNorm || tipoActividad, fecha, 'Doc', ext);
  const mInfo = parsearAnioMesCliente(fecha);

  let cleanB64 = (base64 || '').trim();
  if (cleanB64.includes(',')) cleanB64 = cleanB64.substring(cleanB64.indexOf(',') + 1);
  cleanB64 = cleanB64.replace(/\s+/g, '');

  const payload = {
    tipoOperacion: 'upload_actividad_documento',
    tipoActividad: tipoNorm || tipoActividad,
    fechaActividad: fecha,
    estadoActividad: 'Completado',
    detalle: 'Doc',
    preventor: localStorage.getItem('hys_ultimo_preventor') || 'Preventor HyS',
    observaciones: 'Subido desde panel lateral',
    permitirReemplazo: true,
    fileBase64: cleanB64,
    originalFileName: originalFileName,
    mimeType: mimeType || 'application/pdf',
    establecimiento: {
      id: est.id,
      organismo: est.organismo,
      razonSocial: est.razonSocial || est.organismo,
      nombreEstablecimiento: est.nombreEstablecimiento,
      domicilio: est.domicilio,
      localidad: est.localidad,
      nroEstab: est.nroEstab,
      cuit: est.cuit
    }
  };

  let driveUrl = '';
  let driveFileId = '';
  let registroId = 'ACT_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);

  try {
    const webhookUrl = getWebhookUrl();
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const resJson = await response.json();
    if (resJson && resJson.status === 'success') {
      driveUrl = resJson.fileUrl || '';
      driveFileId = resJson.fileId || '';
      registroId = resJson.registroId || registroId;
      if (resJson.estabFolderUrl) {
        AppState.carpetasEstablecimientos[est.id] = {
          url: resJson.estabFolderUrl,
          id: resJson.estabFolderId || '',
          folderName: obtenerNombreCarpetaEstablecimiento(est),
          orgFolderUrl: resJson.orgFolderUrl || '',
          orgFolderName: est.organismo
        };
        guardarCarpetasEstablecimientosLocal();
        actualizarEnlacesCarpetaLateral(est);
      }
    }
  } catch (err) {
    console.warn('Subida en background a Sheets:', err);
  }

  if (!AppState.actividadesRegistradas[est.id]) {
    AppState.actividadesRegistradas[est.id] = [];
  }

  const nuevoRegistro = {
    id: registroId,
    tipoActividad: tipoNorm || tipoActividad,
    fechaActividad: fecha,
    estadoActividad: 'Completado',
    detalle: 'Doc',
    preventor: localStorage.getItem('hys_ultimo_preventor') || 'Preventor HyS',
    observaciones: 'Subido desde panel lateral',
    fileName: codedFileName,
    fileUrl: driveUrl,
    fileId: driveFileId,
    monthFolderUrl: (AppState.carpetasMensuales[mInfo.key] && AppState.carpetasMensuales[mInfo.key].url) || '',
    monthKey: mInfo.key,
    monthLabel: mInfo.label,
    timestamp: new Date().toISOString()
  };

  AppState.actividadesRegistradas[est.id].push(nuevoRegistro);
  guardarLegajoLocal();
}
window.guardarActividadConArchivo = guardarActividadConArchivo;

/**
 * Guarda los documentos del panel lateral en Google Drive y actualiza el legajo
 */
async function guardarDocumentosDetectadosLateral() {
  const est = AppState.establecimientoSeleccionado;
  if (!est) {
    mostrarToast('⚠️ Seleccioná primero una sede de la tabla antes de guardar documentos.');
    return;
  }
  if (archivosDetectadosLateral.length === 0) {
    mostrarToast('No hay archivos pendientes para guardar. Soltá o seleccioná un archivo primero.');
    return;
  }
  const btnGuardar = document.getElementById('side-btn-guardar-drive');
  if (btnGuardar) {
    btnGuardar.disabled = true;
    btnGuardar.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Guardando en Drive...`;
  }

  const cantidad = archivosDetectadosLateral.length;
  try {
    for (const item of archivosDetectadosLateral) {
      const estIdFinal = item.estId || (AppState.establecimientoSeleccionado ? AppState.establecimientoSeleccionado.id : null);
      await guardarActividadConArchivo(estIdFinal, item.tipoActividad, item.fecha, item.name, item.base64, item.mime);
    }
    mostrarToast(`✓ Se guardaron ${cantidad} documento${cantidad > 1 ? 's' : ''} exitosamente.`);
    archivosDetectadosLateral = [];
    const container = document.getElementById('side-detected-container');
    if (container) container.style.display = 'none';

    renderListaEstablecimientos();
    if (AppState.establecimientoSeleccionado) {
      actualizarFichaLateralMaqueta(AppState.establecimientoSeleccionado);
    }
    renderRepositorioGlobal(true);
    renderMatrizAnual();
    renderDashboard();
  } catch (err) {
    console.error('Error al guardar en Drive:', err);
    mostrarToast('⚠️ Se guardaron los documentos localmente.');
  } finally {
    if (btnGuardar) {
      btnGuardar.disabled = false;
      btnGuardar.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Guardar documentos en Drive';
    }
  }
}
window.guardarDocumentosDetectadosLateral = guardarDocumentosDetectadosLateral;

// ==================== CONFIGURACIÓN Y MODELO DEL PLAN ANUAL HyS ====================
const PLAN_HYS_CONFIG = {
  UNIVERSO_TOTAL_SEDES: 452,
  META_SEDES_ANUAL: 370,
  META_SEDES_MENSUAL: 30,
  META_VISITAS_ANUAL: 1000,
  MES_INICIO_CICLO: 9, // Septiembre
  ANIO_INICIO_CICLO: 2026
};

const CICLO_MESES_ANUAL = [
  { key: '2026-09', cod: '09', anio: 2026, mes: 9, label: 'Sep 26', nombre: 'Septiembre' },
  { key: '2026-10', cod: '10', anio: 2026, mes: 10, label: 'Oct 26', nombre: 'Octubre' },
  { key: '2026-11', cod: '11', anio: 2026, mes: 11, label: 'Nov 26', nombre: 'Noviembre' },
  { key: '2026-12', cod: '12', anio: 2026, mes: 12, label: 'Dic 26', nombre: 'Diciembre' },
  { key: '2027-01', cod: '01', anio: 2027, mes: 1, label: 'Ene 27', nombre: 'Enero' },
  { key: '2027-02', cod: '02', anio: 2027, mes: 2, label: 'Feb 27', nombre: 'Febrero' },
  { key: '2027-03', cod: '03', anio: 2027, mes: 3, label: 'Mar 27', nombre: 'Marzo' },
  { key: '2027-04', cod: '04', anio: 2027, mes: 4, label: 'Abr 27', nombre: 'Abril' }
];

/**
 * Actualiza la barra de avance en el tiempo del ciclo Sep 2026 – Abr 2027 (inclusive)
 */
function actualizarBarraAvanceTiempoCiclo() {
  const fillEl = document.getElementById('ciclo-tiempo-bar-fill');
  const pctEl = document.getElementById('ciclo-tiempo-pct');
  const diasEl = document.getElementById('ciclo-tiempo-dias');
  const mesActualEl = document.getElementById('ciclo-tiempo-mes-actual');
  const hitosEl = document.getElementById('ciclo-tiempo-hitos');
  if (!fillEl || !pctEl) return;

  const inicio = new Date(2026, 8, 1, 0, 0, 0); // 1 Sep 2026
  const fin = new Date(2027, 3, 30, 23, 59, 59); // 30 Abr 2027 (inclusive)
  const ahora = new Date();

  const msPorDia = 24 * 60 * 60 * 1000;
  const totalMs = fin.getTime() - inicio.getTime();
  const transcurridoMs = Math.max(0, Math.min(totalMs, ahora.getTime() - inicio.getTime()));
  const pct = (transcurridoMs / totalMs) * 100;

  const diasTotales = Math.round(totalMs / msPorDia);
  const diasTranscurridos = Math.min(diasTotales, Math.max(0, Math.floor((ahora.getTime() - inicio.getTime()) / msPorDia) + (ahora >= inicio ? 1 : 0)));
  const diasRestantes = Math.max(0, diasTotales - diasTranscurridos);

  fillEl.style.width = `${pct.toFixed(1)}%`;
  pctEl.textContent = `${pct.toFixed(1)}%`;
  if (diasEl) {
    diasEl.textContent = `${diasTranscurridos} / ${diasTotales} días · ${diasRestantes} restantes`;
  }

  const anioHoy = ahora.getFullYear();
  const mesHoy = ahora.getMonth() + 1;
  const idxMesActual = CICLO_MESES_ANUAL.findIndex(m => m.anio === anioHoy && m.mes === mesHoy);

  if (mesActualEl) {
    if (ahora < inicio) {
      mesActualEl.textContent = 'Ciclo aún no iniciado';
    } else if (ahora > fin) {
      mesActualEl.textContent = 'Ciclo finalizado (30/04/2027)';
    } else if (idxMesActual >= 0) {
      const mObj = CICLO_MESES_ANUAL[idxMesActual];
      mesActualEl.innerHTML = `Mes en curso: <strong style="color:#0F4C5C;">${mObj.nombre} ${mObj.anio}</strong> (M${idxMesActual} · ${idxMesActual + 1} de ${CICLO_MESES_ANUAL.length})`;
    }
  }

  if (hitosEl) {
    const periodoHoy = anioHoy * 100 + mesHoy;
    hitosEl.innerHTML = CICLO_MESES_ANUAL.map((m, idx) => {
      const pM = m.anio * 100 + m.mes;
      const esActual = (idx === idxMesActual);
      const esPasado = pM < periodoHoy;
      const color = esActual ? '#0F4C5C' : (esPasado ? '#0284c7' : '#94a3b8');
      const weight = esActual ? '700' : (esPasado ? '600' : '400');
      const bg = esActual ? 'background:#E3EDEF;border-radius:3px;padding:1px 0;' : 'padding:1px 0;';
      return `<div style="color:${color};font-weight:${weight};${bg}" title="${m.nombre} ${m.anio} (M${idx})">${m.label}</div>`;
    }).join('');
  }
}
window.actualizarBarraAvanceTiempoCiclo = actualizarBarraAvanceTiempoCiclo;
const MESES_PREVIOS_2026 = [
  { key: '2026-04', cod: '04', anio: 2026, mes: 4, label: 'Abr 26', nombre: 'Abril' },
  { key: '2026-05', cod: '05', anio: 2026, mes: 5, label: 'May 26', nombre: 'Mayo' },
  { key: '2026-06', cod: '06', anio: 2026, mes: 6, label: 'Jun 26', nombre: 'Junio' },
  { key: '2026-07', cod: '07', anio: 2026, mes: 7, label: 'Jul 26', nombre: 'Julio' }
];
const MESES_ANUAL_2026 = CICLO_MESES_ANUAL;
if (typeof window !== 'undefined') {
  window.CICLO_MESES_ANUAL = CICLO_MESES_ANUAL;
  window.MESES_PREVIOS_2026 = MESES_PREVIOS_2026;
  window.MESES_ANUAL_2026 = MESES_ANUAL_2026;
}

/**
 * Genera un anillo Donut SVG proporcional y estilizado
 */
function renderSvgDonut(porcentaje, colorPrimario = '#0F4C5C', colorResidual = '#E2E8F0', size = 52) {
  const pct = Math.max(0, Math.min(100, parseFloat(porcentaje) || 0));
  const radio = 20;
  const cx = size / 2;
  const cy = size / 2;
  const circ = 2 * Math.PI * radio;
  const strokeOffset = circ - (pct / 100) * circ;
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${cx}" cy="${cy}" r="${radio}" fill="none" stroke="${colorResidual}" stroke-width="5" />
      <circle cx="${cx}" cy="${cy}" r="${radio}" fill="none" stroke="${colorPrimario}" stroke-width="5"
        stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${strokeOffset.toFixed(2)}"
        stroke-linecap="round"
        transform="rotate(-90 ${cx} ${cy})" style="transition: stroke-dashoffset 0.5s ease;" />
      <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#17202A">${Math.round(pct)}%</text>
    </svg>
  `;
}

/**
 * Normaliza y extrae mes y año de cualquier actividad o registro
 */
function extraerMesAnioActividad(act) {
  if (!act) return { anio: null, mes: null, codMes: null, key: '' };
  const f = act.fechaActividad || (act.data && act.data.fecha) || act.fecha;
  const mInfo = parsearAnioMesCliente(f);
  if (mInfo && mInfo.mes && mInfo.anio) {
    const cod = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
    const key = `${mInfo.anio}-${cod}`;
    return { anio: mInfo.anio, mes: mInfo.mes, codMes: cod, key };
  }
  if (act.monthKey && act.monthKey.length >= 7) {
    const p = act.monthKey.split('-');
    if (p.length === 2) {
      const anio = parseInt(p[0], 10);
      const mes = parseInt(p[1], 10);
      const cod = p[1].padStart(2, '0');
      return { anio, mes, codMes: cod, key: `${anio}-${cod}` };
    }
  }
  return { anio: null, mes: null, codMes: null, key: '' };
}

/**
 * Motor central de cálculo de indicadores de avance y stocks del Plan Anual
 * Metas: 370 sedes acordadas, 1.000 visitas anuales (CV subidas), cadencia 25 a 30 sedes/mes
 */
function calcularMetricasPlanAnual(periodoKey = 'ciclo') {
  const anioEvaluado = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
  const allEsts = Object.values(AppState.establecimientos);
  const sedesUnicasCiclo = new Set();
  let totalCvCiclo = 0;
  let totalAccionesCiclo = 0;

  const conteoTareasTotal = {};
  const sedesPorTareaTotal = {};

  const timelineSedesMes = {};
  const timelineVisitasMes = {};
  const timelineAccionesMes = {};
  const detallesMes = {};

  CICLO_MESES_ANUAL.forEach(m => {
    timelineSedesMes[m.key] = new Set();
    timelineVisitasMes[m.key] = 0;
    timelineAccionesMes[m.key] = 0;
    detallesMes[m.key] = { mediciones: 0, ergoFuego: 0, aguaRgrl: 0, cv: 0, sedes1000: new Set() };
  });

  const sedesPeriodo = new Set();
  let totalCvPeriodo = 0;
  let totalAccionesPeriodo = 0;
  const conteoTareasPeriodo = {};
  const sedesPorTareaPeriodo = {};
  const sedesPorOrgPeriodo = {};

  const sedesRgrlCiclo = new Set();
  const sedesRarCiclo = new Set();
  const sedesSvccCiclo = new Set();
  const sedesRgrlPeriodo = new Set();
  const sedesRarPeriodo = new Set();
  const sedesSvccPeriodo = new Set();

  let totalSup1000 = 0;
  let conMedSup1000 = 0;
  let sedesMenoresTotal = 0;
  let sedesMenoresVisitadas = 0;

  let totMedicionesCiclo = 0;
  let totErgoFuegoCiclo = 0;
  let totAguaRgrlCiclo = 0;

  let totMedicionesPeriodo = 0;
  let totErgoFuegoPeriodo = 0;
  let totAguaRgrlPeriodo = 0;

  const orgAgregado = {};

  allEsts.forEach(est => {
    const acts = obtenerActividadesDeSede(est) || [];

    // Actividades que corresponden al Plan Oficial (Ciclo Sep 2026 - Abr 2027 inclusive)
    const actsDelCiclo = acts.filter(a => {
      const fInfo = extraerMesAnioActividad(a);
      if (!fInfo.anio || !fInfo.mes) return false;
      return (fInfo.anio === 2026 && fInfo.mes >= 9) || (fInfo.anio === 2027 && fInfo.mes <= 4);
    });

    const fEstInfo = est.fecha ? parsearAnioMesCliente(est.fecha) : null;
    const tieneActividadCiclo = actsDelCiclo.length > 0 || (est.data && (!est.fecha || (fEstInfo && fEstInfo.anio === 2026 && fEstInfo.mes >= 9)));

    if (tieneActividadCiclo) {
      sedesUnicasCiclo.add(est.id);
    }

    const orgNombre = (est.organismo || est.razonSocial || 'Otros Organismos').trim();
    if (!orgAgregado[orgNombre]) {
      orgAgregado[orgNombre] = { totalSedes: 0, sedesVisitadas: 0, totalVisitas: 0, sedesRgrl: 0, sedesRar: 0, sedesSvcc: 0 };
    }
    orgAgregado[orgNombre].totalSedes++;
    if (tieneActividadCiclo) orgAgregado[orgNombre].sedesVisitadas++;

    // Relevamientos Normativos SRT (RGRL, RAR sin expuestos, SVCC)
    const hasRgrlEst = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'confeccion_rgrl') || (est.rgrl && String(est.rgrl).toUpperCase() !== 'NO') || !!est.checklistRealizado;
    const hasRarEst = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'confeccion_rar') || (est.rar && String(est.rar).toUpperCase() !== 'NO');
    const hasSvccEst = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'vigilancia_svcc') || (est.svcc && String(est.svcc).toUpperCase() !== 'NO') || (est.cancerigenos && String(est.cancerigenos).toUpperCase() !== 'NO');

    if (hasRgrlEst) {
      sedesRgrlCiclo.add(est.id);
      orgAgregado[orgNombre].sedesRgrl++;
    }
    if (hasRarEst) {
      sedesRarCiclo.add(est.id);
      orgAgregado[orgNombre].sedesRar++;
    }
    if (hasSvccEst) {
      sedesSvccCiclo.add(est.id);
      orgAgregado[orgNombre].sedesSvcc++;
    }

    const numSup = Number(est.superficie);
    const esGranSup = numSup >= 1000;
    if (esGranSup) {
      totalSup1000++;
      const tieneMed = actsDelCiclo.some(a => {
        const norm = normalizarTipoActividad(a.tipoActividad);
        return norm === 'medicion_pat' || norm === 'medicion_ruido' || norm === 'medicion_iluminacion' || norm === 'carga_fuego';
      });
      if (tieneMed) conMedSup1000++;
    } else if (numSup > 0) {
      sedesMenoresTotal++;
      if (tieneActividadCiclo) sedesMenoresVisitadas++;
    }

    // Acumuladores del consolidado oficial del ciclo
    actsDelCiclo.forEach(a => {
      totalAccionesCiclo++;
      orgAgregado[orgNombre].totalVisitas++;

      const tNorm = normalizarTipoActividad(a.tipoActividad) || 'informe_tecnico';
      const isCv = (tNorm === 'constancia_visita');
      if (isCv) {
        totalCvCiclo++;
      }

      conteoTareasTotal[tNorm] = (conteoTareasTotal[tNorm] || 0) + 1;
      if (!sedesPorTareaTotal[tNorm]) sedesPorTareaTotal[tNorm] = new Set();
      sedesPorTareaTotal[tNorm].add(est.id);

      if (tNorm === 'medicion_pat' || tNorm === 'medicion_ruido' || tNorm === 'medicion_iluminacion') {
        totMedicionesCiclo++;
      } else if (tNorm === 'res_886' || tNorm === 'carga_fuego') {
        totErgoFuegoCiclo++;
      } else if (tNorm === 'muestra_agua' || tNorm === 'analisis_agua' || tNorm === 'confeccion_rgrl' || tNorm === 'confeccion_rar') {
        totAguaRgrlCiclo++;
      }
    });

    // Alimentación estricta de la línea de tiempo por año y mes
    acts.forEach(a => {
      const fInfo = extraerMesAnioActividad(a);
      const tNorm = normalizarTipoActividad(a.tipoActividad) || 'informe_tecnico';
      const isCv = (tNorm === 'constancia_visita');

      if (fInfo.key && timelineSedesMes[fInfo.key]) {
        timelineSedesMes[fInfo.key].add(est.id);
        timelineAccionesMes[fInfo.key] = (timelineAccionesMes[fInfo.key] || 0) + 1;
        if (isCv) {
          timelineVisitasMes[fInfo.key] = (timelineVisitasMes[fInfo.key] || 0) + 1;
        }

        if (detallesMes[fInfo.key]) {
          if (isCv) detallesMes[fInfo.key].cv = (detallesMes[fInfo.key].cv || 0) + 1;
          if (tNorm === 'medicion_pat' || tNorm === 'medicion_ruido' || tNorm === 'medicion_iluminacion') {
            detallesMes[fInfo.key].mediciones++;
          } else if (tNorm === 'res_886' || tNorm === 'carga_fuego') {
            detallesMes[fInfo.key].ergoFuego++;
          } else if (tNorm === 'muestra_agua' || tNorm === 'analisis_agua' || tNorm === 'confeccion_rgrl' || tNorm === 'confeccion_rar') {
            detallesMes[fInfo.key].aguaRgrl++;
          }
          if (esGranSup) {
            detallesMes[fInfo.key].sedes1000.add(est.id);
          }
        }
      }

      // Evaluar si coincide con el período seleccionado (periodoKey)
      let coincidePeriodo = false;
      if (periodoKey === 'ciclo') {
        coincidePeriodo = (fInfo.anio === 2026 && fInfo.mes >= 9) || (fInfo.anio === 2027 && fInfo.mes <= 4);
      } else if (periodoKey === 'todos' || periodoKey === '2026_completo') {
        coincidePeriodo = (fInfo.anio === 2026);
      } else if (periodoKey.includes('-')) {
        const parts = periodoKey.split('-');
        const tAnio = parseInt(parts[0], 10);
        const tMes = parseInt(parts[1], 10);
        coincidePeriodo = (fInfo.anio === tAnio && fInfo.mes === tMes);
      } else {
        const mCiclo = CICLO_MESES_ANUAL.find(m => m.cod === periodoKey);
        if (mCiclo) {
          coincidePeriodo = (fInfo.anio === mCiclo.anio && fInfo.mes === mCiclo.mes);
        } else {
          const tMes = parseInt(periodoKey, 10);
          const tAnio = parseInt(anioEvaluado, 10) || 2026;
          coincidePeriodo = (fInfo.anio === tAnio && fInfo.mes === tMes);
        }
      }

      if (coincidePeriodo) {
        sedesPeriodo.add(est.id);
        totalAccionesPeriodo++;
        if (isCv) totalCvPeriodo++;

        if (tNorm === 'medicion_pat' || tNorm === 'medicion_ruido' || tNorm === 'medicion_iluminacion') {
          totMedicionesPeriodo++;
        } else if (tNorm === 'res_886' || tNorm === 'carga_fuego') {
          totErgoFuegoPeriodo++;
        } else if (tNorm === 'muestra_agua' || tNorm === 'analisis_agua' || tNorm === 'confeccion_rgrl' || tNorm === 'confeccion_rar') {
          totAguaRgrlPeriodo++;
        }

        conteoTareasPeriodo[tNorm] = (conteoTareasPeriodo[tNorm] || 0) + 1;
        if (!sedesPorTareaPeriodo[tNorm]) sedesPorTareaPeriodo[tNorm] = new Set();
        sedesPorTareaPeriodo[tNorm].add(est.id);

        if (tNorm === 'confeccion_rgrl') sedesRgrlPeriodo.add(est.id);
        if (tNorm === 'confeccion_rar') sedesRarPeriodo.add(est.id);
        if (tNorm === 'vigilancia_svcc') sedesSvccPeriodo.add(est.id);

        const orgKey = obtenerAbreviaturaOrganismo(orgNombre);
        if (!sedesPorOrgPeriodo[orgKey]) {
          sedesPorOrgPeriodo[orgKey] = { nombre: orgNombre, count: 0 };
        }
      }
    });

    // Contar sedes por organismo en el período
    const sedeEnPeriodo = acts.some(a => {
      const fInfo = extraerMesAnioActividad(a);
      if (periodoKey === 'ciclo') return (fInfo.anio === 2026 && fInfo.mes >= 9) || (fInfo.anio === 2027 && fInfo.mes <= 4);
      if (periodoKey === 'todos' || periodoKey === '2026_completo') return (fInfo.anio === 2026);
      if (periodoKey.includes('-')) {
        const parts = periodoKey.split('-');
        return (fInfo.anio === parseInt(parts[0], 10) && fInfo.mes === parseInt(parts[1], 10));
      }
      const mCiclo = CICLO_MESES_ANUAL.find(m => m.cod === periodoKey);
      if (mCiclo) return (fInfo.anio === mCiclo.anio && fInfo.mes === mCiclo.mes);
      const tMes = parseInt(periodoKey, 10);
      const tAnio = parseInt(anioEvaluado, 10) || 2026;
      return (fInfo.anio === tAnio && fInfo.mes === tMes);
    });

    if (sedeEnPeriodo) {
      const orgKey = obtenerAbreviaturaOrganismo(orgNombre);
      if (sedesPorOrgPeriodo[orgKey]) {
        sedesPorOrgPeriodo[orgKey].count++;
      }
    }
  });

  // Stocks Anuales Oficiales
  const stockSedesConsumido = sedesUnicasCiclo.size;
  const stockSedesResidual = Math.max(0, PLAN_HYS_CONFIG.META_SEDES_ANUAL - stockSedesConsumido);
  const pctSedesAvance = ((stockSedesConsumido / PLAN_HYS_CONFIG.META_SEDES_ANUAL) * 100).toFixed(1);

  // Meta 1.000: Únicamente cantidad de CV subidas
  const stockVisitasConsumido = totalCvCiclo;
  const stockVisitasResidual = Math.max(0, PLAN_HYS_CONFIG.META_VISITAS_ANUAL - stockVisitasConsumido);
  const pctVisitasAvance = ((stockVisitasConsumido / PLAN_HYS_CONFIG.META_VISITAS_ANUAL) * 100).toFixed(1);

  const promedioVisitas = stockSedesConsumido > 0 ? (stockVisitasConsumido / stockSedesConsumido).toFixed(1) : '0';

  // Cadencia y desvío temporal desde septiembre 2026
  const ahora = new Date();
  let mesesTranscurridos = (ahora.getFullYear() - 2026) * 12 + (ahora.getMonth() + 1) - 8;
  if (mesesTranscurridos < 1) mesesTranscurridos = 1;
  if (mesesTranscurridos > CICLO_MESES_ANUAL.length) mesesTranscurridos = CICLO_MESES_ANUAL.length;

  const metaEsperadaALaFecha = mesesTranscurridos * PLAN_HYS_CONFIG.META_SEDES_MENSUAL;
  const desvioTemporal = stockSedesConsumido - metaEsperadaALaFecha;

  // Ranking de tareas ordenadas: sobre el universo total de prestaciones técnicas
  const esPeriodoFiltro = (periodoKey !== 'ciclo' && periodoKey !== 'todos');
  const fuenteTareas = esPeriodoFiltro ? conteoTareasPeriodo : conteoTareasTotal;
  const fuenteSedesTareas = esPeriodoFiltro ? sedesPorTareaPeriodo : sedesPorTareaTotal;
  const totalAccionesRef = esPeriodoFiltro ? totalAccionesPeriodo : totalAccionesCiclo;

  let maxCountTarea = 1;
  const rankingTareas = Object.keys(CATALOGO_ACTIVIDADES).map(key => {
    const cat = CATALOGO_ACTIVIDADES[key] || { nombre: key, codigo: key, icono: '📋', color: '#4f46e5' };
    const count = fuenteTareas[key] || 0;
    if (count > maxCountTarea) maxCountTarea = count;
    const sedesRecibieron = fuenteSedesTareas[key] ? fuenteSedesTareas[key].size : 0;
    const sharePct = totalAccionesRef > 0 ? ((count / totalAccionesRef) * 100).toFixed(1) : '0';
    const cupoAnualPct = ((count / PLAN_HYS_CONFIG.META_VISITAS_ANUAL) * 100).toFixed(1);
    return {
      key,
      nombre: cat.nombre,
      codigo: cat.codigo || key.toUpperCase(),
      icono: cat.icono || '📋',
      color: cat.color || '#4f46e5',
      count,
      sharePct,
      cupoAnualPct,
      sedesRecibieron
    };
  }).filter(t => !esPeriodoFiltro || t.count > 0).sort((a, b) => b.count - a.count);

  // Resumen por organismo consolidado
  const resumenOrganismos = Object.entries(orgAgregado).map(([nombre, datos]) => {
    const coberturaPct = datos.totalSedes > 0 ? Math.round((datos.sedesVisitadas / datos.totalSedes) * 100) : 0;
    const rgrlPct = datos.totalSedes > 0 ? Math.round(((datos.sedesRgrl || 0) / datos.totalSedes) * 100) : 0;
    const rarPct = datos.totalSedes > 0 ? Math.round(((datos.sedesRar || 0) / datos.totalSedes) * 100) : 0;
    return {
      organismo: nombre,
      totalSedes: datos.totalSedes,
      sedesVisitadas: datos.sedesVisitadas,
      coberturaPct,
      rgrlPct,
      rarPct,
      sedesRgrl: datos.sedesRgrl || 0,
      sedesRar: datos.sedesRar || 0,
      sedesSvcc: datos.sedesSvcc || 0,
      totalVisitas: datos.totalVisitas
    };
  }).sort((a, b) => b.totalSedes - a.totalSedes);

  const sedesRgrlVal = esPeriodoFiltro ? sedesRgrlPeriodo.size : sedesRgrlCiclo.size;
  const sedesRarVal = esPeriodoFiltro ? sedesRarPeriodo.size : sedesRarCiclo.size;
  const sedesSvccVal = esPeriodoFiltro ? sedesSvccPeriodo.size : sedesSvccCiclo.size;
  const metaRefNorm = esPeriodoFiltro ? 30 : PLAN_HYS_CONFIG.META_SEDES_ANUAL;

  const pctRgrlAvance = ((sedesRgrlVal / metaRefNorm) * 100).toFixed(1);
  const pctRarAvance = ((sedesRarVal / metaRefNorm) * 100).toFixed(1);
  const pctSvccAvance = ((sedesSvccVal / metaRefNorm) * 100).toFixed(1);

  return {
    stockSedesConsumido,
    stockSedesResidual,
    pctSedesAvance,
    stockVisitasConsumido,
    stockVisitasResidual,
    pctVisitasAvance,
    promedioVisitas,
    totalSedesRgrl: sedesRgrlVal,
    pctRgrlAvance,
    totalSedesRar: sedesRarVal,
    pctRarAvance,
    totalSedesSvcc: sedesSvccVal,
    pctSvccAvance,
    ritmoMes: sedesPeriodo.size,
    totalCvCiclo,
    totalCvPeriodo,
    totalAccionesCiclo,
    totalAccionesPeriodo,
    desvioTemporal,
    mesesTranscurridos,
    metaEsperadaALaFecha,
    totalSup1000,
    conMedSup1000,
    pctSup1000: totalSup1000 > 0 ? Math.round((conMedSup1000 / totalSup1000) * 100) : 0,
    sedesMenoresTotal,
    sedesMenoresVisitadas,
    totMedicionesCiclo,
    totErgoFuegoCiclo,
    totAguaRgrlCiclo,
    totMedicionesPeriodo,
    totErgoFuegoPeriodo,
    totAguaRgrlPeriodo,
    detallesMes,
    sedesPeriodo,
    conteoTareasPeriodo,
    sedesPorOrgPeriodo,
    timelineSedesMes,
    timelineVisitasMes,
    timelineAccionesMes,
    rankingTareas,
    maxCountTarea,
    resumenOrganismos
  };
}
window.calcularMetricasPlanAnual = calcularMetricasPlanAnual;

/**
 * Renderiza la vista ejecutiva de Plan y Avance Anual
 */
function renderVistaMetricasMaqueta() {
  const selMes = document.getElementById('metricas-filtro-mes');
  const mesSeleccionado = selMes ? selMes.value : 'ciclo';
  actualizarVistaMetricas(mesSeleccionado);
}
window.renderVistaMetricasMaqueta = renderVistaMetricasMaqueta;

// Variables globales para instancias de gráficos y modos
let chartDonutAvanceSedesInstance = null;
let chartDonutAvanceVisitasInstance = null;
let chartAvanceSedesInstance = null;
let chartAvanceAccionesInstance = null;
let chartAccionesPorTipoBarrasInstance = null;
let chartServiciosDonutInstance = null;

let modoChartSedes = 'mensual';    // 'mensual' | 'acumulado'
let modoChartAcciones = 'mensual'; // 'mensual' | 'acumulado'

/**
 * Conmuta entre Visión Mensual y Curva Acumulada en el gráfico de SEDES
 */
function toggleModoChartSedes(modo) {
  modoChartSedes = modo;
  const btnM = document.getElementById('btnToggleChartSedesMensual');
  const btnA = document.getElementById('btnToggleChartSedesAcumulado');
  if (btnM) btnM.classList.toggle('on', modo === 'mensual');
  if (btnA) btnA.classList.toggle('on', modo === 'acumulado');

  const selMes = document.getElementById('metricas-filtro-mes')?.value || 'ciclo';
  const data = calcularMetricasPlanAnual(selMes);
  renderChartAvanceSedes(data);
}
window.toggleModoChartSedes = toggleModoChartSedes;

/**
 * Conmuta entre Visión Mensual y Curva Acumulada en el gráfico de ACCIONES
 */
function toggleModoChartAcciones(modo) {
  modoChartAcciones = modo;
  const btnM = document.getElementById('btnToggleChartAccionesMensual');
  const btnA = document.getElementById('btnToggleChartAccionesAcumulado');
  if (btnM) btnM.classList.toggle('on', modo === 'mensual');
  if (btnA) btnA.classList.toggle('on', modo === 'acumulado');

  const selMes = document.getElementById('metricas-filtro-mes')?.value || 'ciclo';
  const data = calcularMetricasPlanAnual(selMes);
  renderChartAvanceAcciones(data);
}
window.toggleModoChartAcciones = toggleModoChartAcciones;

/**
 * Compatibilidad con llamados anteriores
 */
function toggleModoChartVisitas(modo) {
  toggleModoChartAcciones(modo);
}
window.toggleModoChartVisitas = toggleModoChartVisitas;

function toggleModoPresupuestoHyS(modo) {
  toggleModoChartSedes(modo);
  toggleModoChartAcciones(modo);
}
window.toggleModoPresupuestoHyS = toggleModoPresupuestoHyS;

function toggleModoServicios() {}
window.toggleModoServicios = toggleModoServicios;

/**
 * Renderiza el Gráfico de Anillo de % Avance en Cantidad de Sedes Visitadas
 */
function renderChartDonutAvanceSedes(data) {
  const canvas = document.getElementById('chartDonutAvanceSedes');
  if (!canvas || !window.Chart) return;

  const ctx = canvas.getContext('2d');
  if (chartDonutAvanceSedesInstance) chartDonutAvanceSedesInstance.destroy();

  const visitadas = (data.displaySedes !== undefined) ? data.displaySedes : data.stockSedesConsumido;
  const pendientes = (data.residualSedes !== undefined) ? data.residualSedes : data.stockSedesResidual;
  const pctStr = (data.pctSedes !== undefined) ? data.pctSedes : data.pctSedesAvance;
  const labelVis = data.esMesEsp ? 'Sedes en el Mes' : 'Sedes Visitadas';

  chartDonutAvanceSedesInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: [labelVis, 'Sedes Pendientes'],
      datasets: [{
        data: [visitadas, pendientes],
        backgroundColor: ['#0F4C5C', '#E2E8F0'],
        borderWidth: 0,
        hoverOffset: 3
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(c) {
              const val = c.parsed;
              const tot = visitadas + pendientes;
              const pct = tot > 0 ? ((val / tot) * 100).toFixed(1) : 0;
              return ` ${c.label}: ${val} (${pct}%)`;
            }
          }
        }
      },
      cutout: '74%'
    }
  });

  const centerPct = document.getElementById('donut-sedes-center-pct');
  if (centerPct) centerPct.textContent = `${pctStr}%`;
  const lblVis = document.getElementById('lbl-donut-sedes-vis');
  if (lblVis) lblVis.textContent = visitadas;
  const lblPend = document.getElementById('lbl-donut-sedes-pend');
  if (lblPend) lblPend.textContent = pendientes;
}

/**
 * Renderiza el Gráfico de Anillo de % Avance en Cantidad de Visitas (CV Subidas vs 1.000)
 */
function renderChartDonutAvanceVisitas(data) {
  const canvas = document.getElementById('chartDonutAvanceVisitas');
  if (!canvas || !window.Chart) return;

  const ctx = canvas.getContext('2d');
  if (chartDonutAvanceVisitasInstance) chartDonutAvanceVisitasInstance.destroy();

  const subidas = (data.displayVisitas !== undefined) ? data.displayVisitas : data.stockVisitasConsumido;
  const disp = (data.residualVisitas !== undefined) ? data.residualVisitas : data.stockVisitasResidual;
  const pctStr = (data.pctVisitas !== undefined) ? data.pctVisitas : data.pctVisitasAvance;
  const labelSub = data.esMesEsp ? 'CV en el Mes' : 'CV Subidas';

  chartDonutAvanceVisitasInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: [labelSub, 'Visitas Disponibles'],
      datasets: [{
        data: [subidas, disp],
        backgroundColor: ['#0284c7', '#E2E8F0'],
        borderWidth: 0,
        hoverOffset: 3
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(c) {
              const val = c.parsed;
              const tot = subidas + disp;
              const pct = tot > 0 ? ((val / tot) * 100).toFixed(1) : 0;
              return ` ${c.label}: ${val} (${pct}%)`;
            }
          }
        }
      },
      cutout: '74%'
    }
  });

  const centerPct = document.getElementById('donut-visitas-center-pct');
  if (centerPct) centerPct.textContent = `${pctStr}%`;
  const lblSub = document.getElementById('lbl-donut-cv-sub');
  if (lblSub) lblSub.textContent = subidas;
  const lblDisp = document.getElementById('lbl-donut-cv-disp');
  if (lblDisp) lblDisp.textContent = disp;
}

/**
 * Renderiza el Gráfico Independiente 1: Avance de Sedes Relevadas vs Meta
 */
function renderChartAvanceSedes(data) {
  const canvas = document.getElementById('chartAvanceSedes');
  if (!canvas || !window.Chart) return;

  const ctx = canvas.getContext('2d');
  if (chartAvanceSedesInstance) {
    chartAvanceSedesInstance.destroy();
  }

  const totalMeses = CICLO_MESES_ANUAL.length;
  const labels = CICLO_MESES_ANUAL.map(m => m.label);
  const sedesRealesMes = CICLO_MESES_ANUAL.map(m => data.timelineSedesMes[m.key] ? data.timelineSedesMes[m.key].size : 0);
  const metaMensualSedes = new Array(totalMeses).fill(30);

  const ahora = new Date();
  let mesesTranscurridos = (ahora.getFullYear() - 2026) * 12 + (ahora.getMonth() + 1) - 8;
  if (mesesTranscurridos < 1) mesesTranscurridos = 1;
  if (mesesTranscurridos > totalMeses) mesesTranscurridos = totalMeses;

  const sedesAcum = [];
  const metaAcum = [];
  let sumSedes = 0;
  let sumMeta = 0;

  for (let i = 0; i < totalMeses; i++) {
    sumMeta += 30;
    metaAcum.push(i === totalMeses - 1 ? 370 : sumMeta);
    if (i < mesesTranscurridos) {
      sumSedes += sedesRealesMes[i];
      sedesAcum.push(sumSedes);
    } else {
      sedesAcum.push(null);
    }
  }

  let datasets = [];
  if (modoChartSedes === 'mensual') {
    datasets = [
      {
        label: 'Sedes Relevadas en el Mes (Meta: 30)',
        data: sedesRealesMes.map((val, idx) => idx < mesesTranscurridos ? val : (val > 0 ? val : null)),
        backgroundColor: '#0F4C5C',
        borderRadius: 2,
        barPercentage: 0.55
      },
      {
        label: 'Meta Cadencia (30 sedes/mes)',
        data: metaMensualSedes,
        type: 'line',
        borderColor: '#A8470A',
        borderWidth: 2,
        borderDash: [5, 5],
        pointRadius: 3,
        pointBackgroundColor: '#A8470A',
        fill: false
      }
    ];
  } else {
    datasets = [
      {
        label: 'Sedes Acumuladas Reales',
        data: sedesAcum,
        type: 'line',
        borderColor: '#0F4C5C',
        backgroundColor: 'rgba(15, 76, 92, 0.12)',
        fill: true,
        borderWidth: 3,
        pointRadius: 4,
        pointBackgroundColor: '#0F4C5C',
        tension: 0.2
      },
      {
        label: 'Meta Acumulada Anual (370 sedes)',
        data: metaAcum,
        type: 'line',
        borderColor: '#A8470A',
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 3,
        pointBackgroundColor: '#A8470A',
        fill: false
      }
    ];
  }

  chartAvanceSedesInstance = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: { top: 18 }
      },
      plugins: {
        legend: {
          position: 'top',
          labels: { font: { family: 'IBM Plex Sans', size: 12 }, usePointStyle: true }
        },
        tooltip: {
          callbacks: {
            label: function(c) {
              return ` ${c.dataset.label}: ${c.parsed.y} sedes`;
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          grid: { color: '#E3E5E1' },
          ticks: { font: { family: 'IBM Plex Mono', size: 11 } }
        },
        x: {
          grid: { display: false },
          ticks: { font: { family: 'IBM Plex Sans', size: 11 } }
        }
      }
    },
    plugins: [{
      id: 'sedesValuesTop',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const meta = chart.getDatasetMeta(0);
        if (!meta) return;
        meta.data.forEach((element, index) => {
          const val = chart.data.datasets[0].data[index];
          if (val !== null && val !== undefined && val > 0) {
            ctx.save();
            ctx.fillStyle = '#0F4C5C';
            ctx.font = 'bold 11px "IBM Plex Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(String(val), element.x, element.y - 4);
            ctx.restore();
          }
        });
      }
    }]
  });

  const lblUnicas = document.getElementById('lblSedesUnicasChart');
  if (lblUnicas) lblUnicas.textContent = data.stockSedesConsumido;
}

/**
 * Renderiza el Gráfico Independiente 2: Avance de Visitas Efectivas (CV) vs Meta Contractual (1.000)
 */
function renderChartAvanceAcciones(data) {
  const canvas = document.getElementById('chartAvanceVisitas') || document.getElementById('chartAvanceAcciones');
  if (!canvas || !window.Chart) return;

  const ctx = canvas.getContext('2d');
  if (chartAvanceAccionesInstance) {
    chartAvanceAccionesInstance.destroy();
  }

  const totalMeses = CICLO_MESES_ANUAL.length;
  const labels = CICLO_MESES_ANUAL.map(m => m.label);
  const cvRealesMes = CICLO_MESES_ANUAL.map(m => (data.timelineVisitasMes && data.timelineVisitasMes[m.key]) || 0);
  const metaMensualVal = Math.round(PLAN_HYS_CONFIG.META_VISITAS_ANUAL / totalMeses);
  const metaMensualVisitas = new Array(totalMeses).fill(metaMensualVal);

  const ahora = new Date();
  let mesesTranscurridos = (ahora.getFullYear() - 2026) * 12 + (ahora.getMonth() + 1) - 8;
  if (mesesTranscurridos < 1) mesesTranscurridos = 1;
  if (mesesTranscurridos > totalMeses) mesesTranscurridos = totalMeses;

  const cvAcum = [];
  const metaAcumVisitas = [];
  let sumCv = 0;
  let sumMeta = 0;

  for (let i = 0; i < totalMeses; i++) {
    sumMeta += metaMensualVal;
    metaAcumVisitas.push(i === totalMeses - 1 ? 1000 : sumMeta);
    if (i < mesesTranscurridos) {
      sumCv += cvRealesMes[i];
      cvAcum.push(sumCv);
    } else {
      cvAcum.push(null);
    }
  }

  let datasets = [];
  if (modoChartAcciones === 'mensual') {
    datasets = [
      {
        label: 'Constancias de Visita (CV) en el Mes',
        data: cvRealesMes.map((val, idx) => idx < mesesTranscurridos ? val : (val > 0 ? val : null)),
        backgroundColor: '#0284c7',
        borderRadius: 2,
        barPercentage: 0.55
      },
      {
        label: 'Meta Mensual (~83 visitas/mes)',
        data: metaMensualVisitas,
        type: 'line',
        borderColor: '#D97706',
        borderWidth: 2,
        borderDash: [5, 5],
        pointRadius: 3,
        pointBackgroundColor: '#D97706',
        fill: false
      }
    ];
  } else {
    datasets = [
      {
        label: 'Visitas Efectivas (CV) Acumuladas',
        data: cvAcum,
        type: 'line',
        borderColor: '#0284c7',
        backgroundColor: 'rgba(2, 132, 199, 0.12)',
        fill: true,
        borderWidth: 3,
        pointRadius: 4,
        pointBackgroundColor: '#0284c7',
        tension: 0.2
      },
      {
        label: 'Meta Acumulada Anual (1.000 Visitas)',
        data: metaAcumVisitas,
        type: 'line',
        borderColor: '#D97706',
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 3,
        pointBackgroundColor: '#D97706',
        fill: false
      }
    ];
  }

  chartAvanceAccionesInstance = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: { top: 18 }
      },
      plugins: {
        legend: {
          position: 'top',
          labels: { font: { family: 'IBM Plex Sans', size: 12 }, usePointStyle: true }
        },
        tooltip: {
          callbacks: {
            label: function(c) {
              return ` ${c.dataset.label}: ${c.parsed.y} visitas`;
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          grid: { color: '#E3E5E1' },
          ticks: { font: { family: 'IBM Plex Mono', size: 11 } }
        },
        x: {
          grid: { display: false },
          ticks: { font: { family: 'IBM Plex Sans', size: 11 } }
        }
      }
    },
    plugins: [{
      id: 'visitasValuesTop',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const meta = chart.getDatasetMeta(0);
        if (!meta) return;
        meta.data.forEach((element, index) => {
          const val = chart.data.datasets[0].data[index];
          if (val !== null && val !== undefined && val > 0) {
            ctx.save();
            ctx.fillStyle = '#0284c7';
            ctx.font = 'bold 11px "IBM Plex Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(String(val), element.x, element.y - 4);
            ctx.restore();
          }
        });
      }
    }]
  });

  const lblTot = document.getElementById('lblResumenVisitasTotal') || document.getElementById('lblResumenAccionesTotal');
  if (lblTot) lblTot.textContent = `${data.stockVisitasConsumido} CV`;
  const lblRes = document.getElementById('lblResumenVisitasResidual') || document.getElementById('lblResumenAccionesResidual');
  if (lblRes) lblRes.textContent = `${data.stockVisitasResidual} visitas`;
  const lblProm = document.getElementById('lblResumenVisitasPromedio') || document.getElementById('lblResumenAccionesPromedio');
  if (lblProm) lblProm.textContent = `${data.promedioVisitas} CV/sede`;
}
window.renderChartAvanceAcciones = renderChartAvanceAcciones;

function renderChartAvanceVisitas(data) {
  renderChartAvanceAcciones(data);
}
window.renderChartAvanceVisitas = renderChartAvanceVisitas;

/**
 * Renderiza el Gráfico de Barras con Cantidades por Tipo de Acción
 */
function renderChartAccionesPorTipoBarras(data) {
  const canvas = document.getElementById('chartAccionesPorTipoBarras') || document.getElementById('chartAccionesBarras');
  if (!canvas || !window.Chart) return;

  const ctx = canvas.getContext('2d');
  if (chartAccionesPorTipoBarrasInstance) {
    chartAccionesPorTipoBarrasInstance.destroy();
  }

  const tareasValidas = data.rankingTareas.filter(t => t.count > 0 || data.rankingTareas.length <= 10);
  const labels = tareasValidas.map(t => t.nombre);
  const values = tareasValidas.map(t => t.count);
  const colors = tareasValidas.map(t => t.color || '#2563EB');

  chartAccionesPorTipoBarrasInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [{
        label: 'Cantidad de Acciones',
        data: values,
        backgroundColor: colors,
        borderRadius: 3,
        barPercentage: 0.65
      }]
    },
    options: {
      indexAxis: 'y', // Barras horizontales
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: { right: 35, top: 4 }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(c) {
              return ` ${c.parsed.x} acciones realizadas`;
            }
          }
        }
      },
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: '#E3E5E1' },
          ticks: { font: { family: 'IBM Plex Mono', size: 10 } }
        },
        y: {
          grid: { display: false },
          ticks: { font: { family: 'IBM Plex Sans', size: 10, weight: 600 } }
        }
      }
    },
    plugins: [{
      id: 'horizontalBarLabels',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const meta = chart.getDatasetMeta(0);
        if (!meta) return;
        meta.data.forEach((bar, index) => {
          const val = chart.data.datasets[0].data[index];
          if (val !== null && val !== undefined && val > 0) {
            ctx.save();
            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 11.5px "IBM Plex Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(val), bar.x + 6, bar.y);
            ctx.restore();
          }
        });
      }
    }]
  });
}
window.renderChartAccionesPorTipoBarras = renderChartAccionesPorTipoBarras;

/**
 * Renderiza el Gráfico Donut de distribución porcentual por tipo de acción
 */
function renderChartServiciosDonut(data) {
  const canvas = document.getElementById('chartServiciosDonut');
  if (!canvas || !window.Chart) return;

  const ctx = canvas.getContext('2d');
  if (chartServiciosDonutInstance) chartServiciosDonutInstance.destroy();

  const tareasConDatos = data.rankingTareas.filter(t => t.count > 0);
  const tareasRef = tareasConDatos.length > 0 ? tareasConDatos : data.rankingTareas.slice(0, 5);

  const labels = tareasRef.map(t => t.nombre);
  const values = tareasRef.map(t => t.count);
  const colors = tareasRef.map(t => t.color || '#0F4C5C');

  chartServiciosDonutInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: labels,
      datasets: [{
        data: values,
        backgroundColor: colors,
        borderWidth: 2,
        borderColor: '#fff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'right',
          labels: {
            font: { family: 'IBM Plex Sans', size: 11 },
            boxWidth: 12,
            generateLabels: function(chart) {
              const d = chart.data;
              if (d.labels.length && d.datasets.length) {
                const total = d.datasets[0].data.reduce((a, b) => a + b, 0);
                return d.labels.map((lbl, i) => {
                  const val = d.datasets[0].data[i];
                  const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0';
                  return {
                    text: `${lbl}: ${val} (${pct}%)`,
                    fillStyle: d.datasets[0].backgroundColor[i],
                    hidden: false,
                    index: i
                  };
                });
              }
              return [];
            }
          }
        },
        tooltip: {
          callbacks: {
            label: function(c) {
              const val = c.parsed;
              const total = c.dataset.data.reduce((a, b) => a + b, 0);
              const pct = total > 0 ? ((val / total) * 100).toFixed(1) : 0;
              return ` ${c.label}: ${val} (${pct}%)`;
            }
          }
        }
      },
      cutout: '58%'
    },
    plugins: [{
      id: 'donutSliceLabels',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        chart.data.datasets.forEach((dataset, datasetIndex) => {
          const meta = chart.getDatasetMeta(datasetIndex);
          const total = dataset.data.reduce((a, b) => a + b, 0);
          if (total <= 0) return;
          meta.data.forEach((element, index) => {
            const val = dataset.data[index];
            if (val > 0) {
              const pct = (val / total) * 100;
              if (pct >= 6) {
                const pos = element.tooltipPosition();
                ctx.save();
                ctx.fillStyle = '#FFFFFF';
                ctx.font = 'bold 11px "IBM Plex Sans", sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.shadowColor = 'rgba(0,0,0,0.6)';
                ctx.shadowBlur = 3;
                ctx.fillText(`${pct.toFixed(0)}%`, pos.x, pos.y);
                ctx.restore();
              }
            }
          });
        });
      }
    }]
  });
}

/**
 * Renderiza la tabla ejecutiva mensual del ciclo Sep 2026 – Ago 2027
 */
function renderTablaResumenMensualHyS(data) {
  const tbody = document.getElementById('tablaResumenMensualBody');
  if (!tbody) return;

  const ahora = new Date();
  let mesesTranscurridos = (ahora.getFullYear() - 2026) * 12 + (ahora.getMonth() + 1) - 8;
  if (mesesTranscurridos < 1) mesesTranscurridos = 1;
  if (mesesTranscurridos > CICLO_MESES_ANUAL.length) mesesTranscurridos = CICLO_MESES_ANUAL.length;

  let acumSedes = 0;
  let acumMeta = 0;

  const html = CICLO_MESES_ANUAL.map((m, idx) => {
    const isTranscurrido = idx < mesesTranscurridos;
    const isActual = idx === (mesesTranscurridos - 1);
    const metaMes = 30;
    acumMeta += metaMes;

    const sedesReales = data.timelineSedesMes[m.key] ? data.timelineSedesMes[m.key].size : 0;
    const visitasReales = data.timelineVisitasMes[m.key] || 0;
    const accionesReales = (data.timelineAccionesMes && data.timelineAccionesMes[m.key]) ? data.timelineAccionesMes[m.key] : visitasReales;

    let medicionesMes = 0;
    let sedes1000Mes = 0;
    if (data.detallesMes && data.detallesMes[m.key]) {
      medicionesMes = data.detallesMes[m.key].mediciones || 0;
      sedes1000Mes = data.detallesMes[m.key].sedes1000 ? data.detallesMes[m.key].sedes1000.size : 0;
    }

    if (isTranscurrido) {
      acumSedes += sedesReales;
    }

    const desvioAcum = acumSedes - acumMeta;
    const cumplimientoPct = metaMes > 0 ? ((sedesReales / metaMes) * 100).toFixed(1) : '0.0';

    let semaforoHtml = '';
    if (!isTranscurrido) {
      semaforoHtml = '<span class="badge badge-neutral">Programado</span>';
    } else if (isActual) {
      if (sedesReales >= 25) {
        semaforoHtml = `<span class="badge badge-ok"><i class="fa-solid fa-circle-check"></i> En meta (${sedesReales}/30)</span>`;
      } else {
        semaforoHtml = `<span class="badge badge-warn"><i class="fa-solid fa-hourglass-half"></i> En curso (${sedesReales}/30)</span>`;
      }
    } else {
      if (sedesReales >= 25) {
        semaforoHtml = `<span class="badge badge-ok">Cumplido (${cumplimientoPct}%)</span>`;
      } else {
        semaforoHtml = `<span class="badge badge-alert">Retraso (${sedesReales}/30)</span>`;
      }
    }

    const bgRow = isActual ? 'background:#E3EDEF;' : '';

    return `
      <tr style="${bgRow}">
        <td>
          <strong>${m.label} (${m.nombre} ${m.anio})</strong>
          <span style="font-size:10px; color:#5B6670; margin-left:4px;">M${idx}</span>
        </td>
        <td class="m" style="text-align:right;">${metaMes}</td>
        <td class="m" style="text-align:right; font-weight:700; color:var(--primary);">${isTranscurrido ? sedesReales : '-'}</td>
        <td class="m" style="text-align:right; font-weight:600;">
          ${isTranscurrido ? `${accionesReales}${visitasReales > 0 ? ` <span style="font-size:10px;color:#5B6670;font-weight:normal;" title="${visitasReales} Constancias de Visita (CV)">(${visitasReales} CV)</span>` : ''}` : '-'}
        </td>
        <td class="m" style="text-align:right;">${isTranscurrido ? medicionesMes : '-'}</td>
        <td class="m" style="text-align:right;">${isTranscurrido ? sedes1000Mes : '-'}</td>
        <td class="m" style="text-align:right;">${isTranscurrido ? cumplimientoPct + '%' : '-'}</td>
        <td class="m" style="text-align:right; font-weight:600; color:${desvioAcum >= 0 ? 'var(--primary)' : 'var(--alert)'};">
          ${isTranscurrido ? (desvioAcum >= 0 ? `+${desvioAcum}` : `${desvioAcum}`) : '-'}
        </td>
        <td>${semaforoHtml}</td>
      </tr>
    `;
  }).join('');

  tbody.innerHTML = html;
}

/**
 * Actualiza todos los componentes jerárquicos del tablero ejecutivo
 */
function actualizarVistaMetricas(periodoKey = 'ciclo') {
  const data = calcularMetricasPlanAnual(periodoKey);
  const esMesEsp = (periodoKey !== 'ciclo' && periodoKey !== 'todos' && periodoKey !== '2026_completo');

  const metaSedesRef = esMesEsp ? 30 : PLAN_HYS_CONFIG.META_SEDES_ANUAL;
  const metaVisitasRef = esMesEsp ? 83 : PLAN_HYS_CONFIG.META_VISITAS_ANUAL;

  const sedesVal = esMesEsp ? data.ritmoMes : data.stockSedesConsumido;
  const sedesRes = Math.max(0, metaSedesRef - sedesVal);
  const sedesPct = ((sedesVal / metaSedesRef) * 100).toFixed(1);

  const visVal = esMesEsp ? data.totalCvPeriodo : data.stockVisitasConsumido;
  const visRes = Math.max(0, metaVisitasRef - visVal);
  const visPct = ((visVal / metaVisitasRef) * 100).toFixed(1);

  data.esMesEsp = esMesEsp;
  data.displaySedes = sedesVal;
  data.residualSedes = sedesRes;
  data.pctSedes = sedesPct;
  data.displayVisitas = visVal;
  data.residualVisitas = visRes;
  data.pctVisitas = visPct;

  // 1. NIVEL 1: Macrométricas & Stocks (se adaptan si es mes específico o ciclo anual)
  const elSedesCons = document.getElementById('kpi-sedes-consumidas');
  const elSedesMeta = document.getElementById('kpi-sedes-meta');
  const elSedesConsBadge = document.getElementById('kpi-sedes-consumidas-badge');
  const elSedesResBadge = document.getElementById('kpi-sedes-residual-badge');

  if (elSedesCons) elSedesCons.textContent = sedesVal;
  if (elSedesMeta) elSedesMeta.textContent = metaSedesRef;
  if (elSedesConsBadge) elSedesConsBadge.textContent = `${sedesVal} (${sedesPct}%)`;
  if (elSedesResBadge) elSedesResBadge.textContent = `${sedesRes} sedes`;

  const elVisCons = document.getElementById('kpi-visitas-consumidas');
  const elVisMeta = document.getElementById('kpi-visitas-meta');
  const elVisConsBadge = document.getElementById('kpi-visitas-consumidas-badge');
  const elVisResBadge = document.getElementById('kpi-visitas-residual-badge');
  const elVisProm = document.getElementById('kpi-visitas-promedio');

  if (elVisCons) elVisCons.textContent = visVal;
  if (elVisMeta) elVisMeta.textContent = metaVisitasRef.toLocaleString();
  if (elVisConsBadge) elVisConsBadge.textContent = `${visVal} (${visPct}%)`;
  if (elVisResBadge) elVisResBadge.textContent = `${visRes} visitas`;
  if (elVisProm) elVisProm.textContent = esMesEsp ? (sedesVal > 0 ? (visVal / sedesVal).toFixed(1) : '0') : data.promedioVisitas;

  // Actualización de KPIs Normativos SRT (RGRL, RAR sin expuestos, SVCC)
  const elRgrlNum = document.getElementById('kpi-rgrl-num');
  const elRgrlTot = document.getElementById('kpi-rgrl-tot');
  const elRgrlPct = document.getElementById('kpi-rgrl-pct');
  const elRgrlBar = document.getElementById('kpi-rgrl-bar');
  const elRgrlRes = document.getElementById('kpi-rgrl-residual');

  if (elRgrlNum) elRgrlNum.textContent = data.totalSedesRgrl;
  if (elRgrlTot) elRgrlTot.textContent = metaSedesRef;
  if (elRgrlPct) elRgrlPct.textContent = `${data.pctRgrlAvance}%`;
  if (elRgrlBar) elRgrlBar.style.width = `${Math.min(100, data.pctRgrlAvance)}%`;
  if (elRgrlRes) elRgrlRes.textContent = `${Math.max(0, metaSedesRef - data.totalSedesRgrl)} sedes`;

  const elRarNum = document.getElementById('kpi-rar-num');
  const elRarTot = document.getElementById('kpi-rar-tot');
  const elRarPct = document.getElementById('kpi-rar-pct');
  const elRarBar = document.getElementById('kpi-rar-bar');
  const elRarRes = document.getElementById('kpi-rar-residual');

  if (elRarNum) elRarNum.textContent = data.totalSedesRar;
  if (elRarTot) elRarTot.textContent = metaSedesRef;
  if (elRarPct) elRarPct.textContent = `${data.pctRarAvance}%`;
  if (elRarBar) elRarBar.style.width = `${Math.min(100, data.pctRarAvance)}%`;
  if (elRarRes) elRarRes.textContent = `${Math.max(0, metaSedesRef - data.totalSedesRar)} sedes`;

  const elSvccNum = document.getElementById('kpi-svcc-num');
  const elSvccPct = document.getElementById('kpi-svcc-pct');
  const elSvccBar = document.getElementById('kpi-svcc-bar');

  if (elSvccNum) elSvccNum.textContent = data.totalSedesSvcc;
  if (elSvccPct) elSvccPct.textContent = `${data.pctSvccAvance}%`;
  if (elSvccBar) elSvccBar.style.width = `${Math.min(100, data.pctSvccAvance)}%`;

  // Renderizar Gráficos de Anillo de Avance
  renderChartDonutAvanceSedes(data);
  renderChartDonutAvanceVisitas(data);

  // Ritmo mensual & Desvío (si existen en el DOM)
  const elRitmo = document.getElementById('kpi-ritmo-mes');
  const elDesvioCont = document.getElementById('kpi-desvio-container');
  if (elRitmo) elRitmo.textContent = data.ritmoMes;

  if (elDesvioCont) {
    if (periodoKey === 'ciclo' || periodoKey === 'todos' || periodoKey === '2026_completo') {
      if (data.desvioTemporal >= 0) {
        elDesvioCont.innerHTML = `<span class="badge-stock badge-stock-success"><i class="fa-solid fa-circle-check"></i> Al día (+${data.desvioTemporal} vs meta acum.)</span>`;
      } else {
        elDesvioCont.innerHTML = `<span class="badge-stock badge-stock-alert"><i class="fa-solid fa-triangle-exclamation"></i> Con retraso (${data.desvioTemporal} vs meta acum. de ${data.metaEsperadaALaFecha})</span>`;
      }
    } else {
      const faltanMes = Math.max(0, 25 - data.ritmoMes);
      if (data.ritmoMes >= 25) {
        elDesvioCont.innerHTML = `<span class="badge-stock badge-stock-success"><i class="fa-solid fa-circle-check"></i> Meta mensual cumplida (${data.ritmoMes}/30)</span>`;
      } else {
        elDesvioCont.innerHTML = `<span class="badge-stock badge-stock-meta"><i class="fa-solid fa-hourglass-half"></i> En curso: faltan ${faltanMes} para el mín. de 25</span>`;
      }
    }
  }

  // Grandes superficies (si existen en el DOM)
  const elSupMed = document.getElementById('kpi-sup-con-med');
  const elSupTot = document.getElementById('kpi-sup-total');
  const elSupBar = document.getElementById('kpi-sup-bar');
  const elSupPctLbl = document.getElementById('kpi-sup-pct-label');
  if (elSupMed) elSupMed.textContent = data.conMedSup1000;
  if (elSupTot) elSupTot.textContent = data.totalSup1000;
  if (elSupBar) elSupBar.style.width = `${data.pctSup1000}%`;
  if (elSupPctLbl) elSupPctLbl.textContent = `${data.pctSup1000}%`;

  // 2. PANEL DE GLOBITOS / SÍNTESIS INMEDIATA
  const elPeriodoNom = document.getElementById('globitos-titulo-periodo');
  const elGlobTotCont = document.getElementById('globitos-total-sedes-container');
  const elGlobOrgs = document.getElementById('globitos-organismos');
  const elGlobActs = document.getElementById('globitos-actuaciones');

  let mActualObj = CICLO_MESES_ANUAL.find(m => m.key === periodoKey || m.cod === periodoKey);
  if (!mActualObj) {
    mActualObj = MESES_PREVIOS_2026.find(m => m.key === periodoKey || m.cod === periodoKey);
  }
  if (!mActualObj && periodoKey && periodoKey.startsWith('2026-')) {
    const pMes = parseInt(periodoKey.split('-')[1], 10);
    if (!isNaN(pMes) && pMes >= 1 && pMes <= 12) {
      mActualObj = { key: periodoKey, cod: String(pMes).padStart(2, '0'), anio: 2026, mes: pMes, nombre: MESES_NOMBRES[pMes - 1], label: `${MESES_ABR[pMes - 1]} 26` };
    }
  }

  let periodoLabel = 'Período';
  if (periodoKey === 'ciclo') {
    periodoLabel = 'Ciclo Plan Oficial (Sep 26 – Abr 27)';
  } else if (periodoKey === 'todos' || periodoKey === '2026_completo') {
    periodoLabel = 'Año Calendario 2026 Completo (Ene - Dic 2026)';
  } else if (mActualObj) {
    periodoLabel = `Mes de ${mActualObj.nombre} ${mActualObj.anio}`;
  } else {
    periodoLabel = `Mes ${periodoKey}`;
  }

  if (elPeriodoNom) elPeriodoNom.textContent = periodoLabel;

  if (elGlobTotCont) {
    elGlobTotCont.innerHTML = `
      <span class="globito-chip globito-chip-primary">
        <i class="fa-solid fa-building-circle-check"></i> <b>${data.ritmoMes}</b> sedes intervenidas
      </span>
    `;
  }

  // Globitos por organismo
  if (elGlobOrgs) {
    const orgEntries = Object.entries(data.sedesPorOrgPeriodo);
    if (orgEntries.length === 0) {
      elGlobOrgs.innerHTML = `<span class="globito-chip" style="background:#F1F5F9;color:#64748B;font-size:11px;">Sin actuaciones registradas en este período</span>`;
    } else {
      elGlobOrgs.innerHTML = orgEntries.map(([orgAbbr, item]) => {
        let icono = '🏛️';
        if (orgAbbr.includes('CGE') || orgAbbr.includes('EDU')) icono = '🎓';
        else if (orgAbbr.includes('POL')) icono = '👮';
        else if (orgAbbr.includes('SALUD') || orgAbbr.includes('HOSP')) icono = '🏥';
        else if (orgAbbr.includes('VIAL')) icono = '🚜';
        return `
          <span class="globito-chip globito-chip-accent" title="${escapeHtml(item.nombre)}">
            ${icono} <b>${orgAbbr}:</b> ${item.count} sedes
          </span>
        `;
      }).join('');
    }
  }

  // Globitos por tipo de actuación técnica
  if (elGlobActs) {
    const actEntries = Object.entries(data.conteoTareasPeriodo).sort((a, b) => b[1] - a[1]);
    if (actEntries.length === 0) {
      elGlobActs.innerHTML = `<span class="globito-chip" style="background:#F1F5F9;color:#64748B;font-size:11px;">Sin tareas técnicas registradas en este período</span>`;
    } else {
      elGlobActs.innerHTML = actEntries.map(([tKey, count]) => {
        const cat = CATALOGO_ACTIVIDADES[tKey] || { nombre: tKey, codigo: tKey, color: '#0F4C5C' };
        return `
          <span class="globito-chip" title="${escapeHtml(cat.nombre)}">
            <span style="width:8px;height:8px;border-radius:50%;background:${cat.color || '#0F4C5C'};display:inline-block;"></span>
            <b>${cat.codigo || tKey}:</b> ${count}
          </span>
        `;
      }).join('');
    }
  }

  // 3. Resúmenes del Gráfico 1 (Sedes)
  const lblM0 = document.getElementById('lblResumenM0');
  const lblM1 = document.getElementById('lblResumenM1');
  const lblDesv = document.getElementById('lblDesvioAcumulado');

  const sedesM0 = data.timelineSedesMes['2026-09'] ? data.timelineSedesMes['2026-09'].size : 0;
  const sedesM1 = data.timelineSedesMes['2026-10'] ? data.timelineSedesMes['2026-10'].size : 0;

  if (lblM0) lblM0.textContent = `${sedesM0} sedes relevadas (${Math.round((sedesM0/30)*100)}% de meta)`;
  if (lblM1) lblM1.textContent = `${sedesM1} sedes`;
  if (lblDesv) {
    if (data.desvioTemporal >= 0) {
      lblDesv.style.color = 'var(--primary)';
      lblDesv.textContent = `+${data.desvioTemporal} sedes vs meta acumulada (${data.metaEsperadaALaFecha})`;
    } else {
      lblDesv.style.color = 'var(--alert)';
      lblDesv.textContent = `${data.desvioTemporal} sedes vs meta acumulada (${data.metaEsperadaALaFecha})`;
    }
  }

  // Renderizar Gráficos Independientes de Avance
  renderChartAvanceSedes(data);
  renderChartAvanceAcciones(data);

  // 4. Panel Lado a Lado: Gráfico de Barras con Cantidades por Tipo + Gráfico de Anillo con los %
  const elTotActLabel = document.getElementById('stat-total-actividades-label');
  if (elTotActLabel) {
    const totalActsDisplay = (periodoKey === 'ciclo' || periodoKey === 'todos') ? data.totalAccionesCiclo : data.totalAccionesPeriodo;
    elTotActLabel.textContent = `Total acciones técnicas: ${totalActsDisplay} ejecutadas`;
  }

  // Renderizar Gráfico de Barras por Tipo (Izquierda)
  renderChartAccionesPorTipoBarras(data);

  // Renderizar Gráfico de Anillo de Distribución Porcentual (Derecha)
  renderChartServiciosDonut(data);

  // Totales de resumen de servicios
  const elTotMed = document.getElementById('lblTotMediciones');
  const elTotErgo = document.getElementById('lblTotErgoFuego');
  const elTotAgua = document.getElementById('lblTotAguaRgrl');
  const elTotCv = document.getElementById('lblTotCvAcciones');

  const medDisplay = esMesEsp ? data.totMedicionesPeriodo : data.totMedicionesCiclo;
  const ergoDisplay = esMesEsp ? data.totErgoFuegoPeriodo : data.totErgoFuegoCiclo;
  const aguaDisplay = esMesEsp ? data.totAguaRgrlPeriodo : data.totAguaRgrlCiclo;
  const cvDisplay = esMesEsp ? data.totalCvPeriodo : data.totalCvCiclo;

  if (elTotMed) elTotMed.textContent = `${medDisplay} mediciones`;
  if (elTotErgo) elTotErgo.textContent = `${ergoDisplay} tareas`;
  if (elTotAgua) elTotAgua.textContent = `${aguaDisplay} tareas`;
  if (elTotCv) elTotCv.textContent = `${cvDisplay} CV`;

  // 5. Segmentación por m²
  const elGrandesCon = document.getElementById('card-sup-grandes-con');
  const elGrandesTot = document.getElementById('card-sup-grandes-tot');
  const elMenoresVis = document.getElementById('card-sup-menores-vis');
  const elMenoresTot = document.getElementById('card-sup-menores-tot');

  if (elGrandesCon) elGrandesCon.textContent = data.conMedSup1000;
  if (elGrandesTot) elGrandesTot.textContent = data.totalSup1000;
  if (elMenoresVis) elMenoresVis.textContent = data.sedesMenoresVisitadas;
  if (elMenoresTot) elMenoresTot.textContent = data.sedesMenoresTotal;

  // Distribución Consolidada por Organismo
  const elOrgsCont = document.getElementById('contenedor-distribucion-organismos');
  if (elOrgsCont) {
    elOrgsCont.innerHTML = data.resumenOrganismos.slice(0, 12).map(o => {
      let icon = '🏛️';
      if (o.organismo.includes('EDUCACION') || o.organismo.includes('CGE')) icon = '🎓';
      else if (o.organismo.includes('POLICIA')) icon = '👮';
      else if (o.organismo.includes('SALUD')) icon = '🏥';
      else if (o.organismo.includes('VIALIDAD')) icon = '🚜';

      return `
        <div class="org-card-exec" style="background:#fff;border:1px solid #E2E8F0;border-radius:4px;padding:12px;display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <div style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:12px;color:var(--text-main);">
              <span>${icon}</span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:150px;" title="${escapeHtml(o.organismo)}">${escapeHtml(o.organismo)}</span>
            </div>
            <span class="badge-stock ${o.coberturaPct >= 50 ? 'badge-stock-success' : 'badge-stock-meta'}">${o.coberturaPct}%</span>
          </div>
          <div style="width:100%;background:#E2E8F0;border-radius:9999px;height:5px;overflow:hidden;">
            <div style="width:${o.coberturaPct}%;background:var(--primary);height:100%;border-radius:9999px;"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-muted);border-bottom:1px dashed #E2E8F0;padding-bottom:4px;">
            <span>Visitas: <b>${o.sedesVisitadas}</b> / ${o.totalSedes}</span>
            <span><b>${o.totalVisitas}</b> acc.</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-muted);padding-top:2px;">
            <span>RGRL: <b style="color:#1e40af;">${o.rgrlPct}%</b> (${o.sedesRgrl || 0})</span>
            <span>RAR: <b style="color:#0284c7;">${o.rarPct}%</b> (${o.sedesRar || 0})</span>
          </div>
        </div>
      `;
    }).join('');
  }

  // 6. Tabla Resumen Mensual (12 Meses: Sep 2026 – Ago 2027)
  renderTablaResumenMensualHyS(data);
}
window.actualizarVistaMetricas = actualizarVistaMetricas;

/**
 * Selecciona un mes desde el gráfico de evolución temporal
 */
function seleccionarMesEnTimeline(keyMes) {
  const selMes = document.getElementById('metricas-filtro-mes');
  if (selMes) selMes.value = keyMes;
  actualizarVistaMetricas(keyMes);
}
window.seleccionarMesEnTimeline = seleccionarMesEnTimeline;

/**
 * Genera el informe PDF oficial sincronizado con el mes seleccionado
 */
function generarReporteMensualConsultado() {
  const selMes = document.getElementById('metricas-filtro-mes')?.value;
  if (!selMes || selMes === 'ciclo' || selMes === 'todos' || selMes === '2026_completo') {
    // Tomar el mes actual o mes más activo
    const ahoraCod = String(new Date().getMonth() + 1).padStart(2, '0');
    generarReporteMensualPdf(ahoraCod, '2026');
  } else if (selMes.includes('-')) {
    const parts = selMes.split('-');
    generarReporteMensualPdf(parts[1], parts[0]);
  } else {
    const mObj = CICLO_MESES_ANUAL.find(m => m.cod === selMes);
    const yr = mObj ? String(mObj.anio) : '2026';
    generarReporteMensualPdf(selMes, yr);
  }
}
window.generarReporteMensualConsultado = generarReporteMensualConsultado;

/**
 * Exporta un resumen consolidado de indicadores en CSV
 */
function exportarMetricasConsolidadas() {
  const metricas = calcularMetricasPlanAnual(document.getElementById('metricas-filtro-mes')?.value || 'ciclo');
  let csv = "data:text/csv;charset=utf-8,\uFEFF";
  csv += "INDICADOR;VALOR;META;RESIDUAL;PORCENTAJE\n";
  csv += `Stock Sedes Objetivo;${metricas.stockSedesConsumido};${PLAN_HYS_CONFIG.META_SEDES_ANUAL};${metricas.stockSedesResidual};${metricas.pctSedesAvance}%\n`;
  csv += `Stock Acciones HyS;${metricas.stockVisitasConsumido};${PLAN_HYS_CONFIG.META_VISITAS_ANUAL};${metricas.stockVisitasResidual};${metricas.pctVisitasAvance}%\n`;
  csv += `Cumplimiento RGRL (SRT);${metricas.totalSedesRgrl};${PLAN_HYS_CONFIG.META_SEDES_ANUAL};${Math.max(0, PLAN_HYS_CONFIG.META_SEDES_ANUAL - metricas.totalSedesRgrl)};${metricas.pctRgrlAvance}%\n`;
  csv += `Relevamiento RAR;${metricas.totalSedesRar};${PLAN_HYS_CONFIG.META_SEDES_ANUAL};${Math.max(0, PLAN_HYS_CONFIG.META_SEDES_ANUAL - metricas.totalSedesRar)};${metricas.pctRarAvance}%\n`;
  csv += `Vigilancia Cancerígenos (SVCC);${metricas.totalSedesSvcc};-;-;${metricas.pctSvccAvance}%\n`;
  csv += `Ritmo Mensual;${metricas.ritmoMes};${PLAN_HYS_CONFIG.META_SEDES_MENSUAL};-;-\n\n`;

  csv += "TAREA TECNICA;CODIGO;CANTIDAD;PARTICIPACION;SEDES CUBIERTAS\n";
  metricas.rankingTareas.forEach(t => {
    csv += `"${t.nombre}";${t.codigo};${t.count};${t.sharePct}%;${t.sedesRecibieron}\n`;
  });

  csv += "\nORGANISMO;SEDES TOTALES;SEDES VISITADAS;COBERTURA;SEDES RGRL;% RGRL;SEDES RAR;% RAR;TOTAL ACCIONES\n";
  metricas.resumenOrganismos.forEach(o => {
    csv += `"${o.organismo}";${o.totalSedes};${o.sedesVisitadas};${o.coberturaPct}%;${o.sedesRgrl};${o.rgrlPct}%;${o.sedesRar};${o.rarPct}%;${o.totalVisitas}\n`;
  });

  const encodedUri = encodeURI(csv);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `Metricas_Plan_HyS_${new Date().toISOString().substring(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
window.exportarMetricasConsolidadas = exportarMetricasConsolidadas;

/**
 * Abre el modal para seleccionar el tipo de reporte PDF (Nota a Cliente o Reporte Ejecutivo)
 */
function abrirModalSelectorReportePdf(mesParam, anioParam) {
  let mes = mesParam;
  if (!mes || mes === 'todos') {
    const selMes = document.getElementById('filtro-mes')?.value;
    const selMetr = document.getElementById('metricas-filtro-mes')?.value;
    mes = (selMes && selMes !== 'todos') ? selMes : ((selMetr && selMetr !== 'todos') ? selMetr : AppState.filtroMes);
  }
  const anio = anioParam || AppState.matrizAnio || '2026';
  window._reporteTargetMes = mes;
  window._reporteTargetAnio = anio;

  const mesNum = parseInt(mes, 10);
  const mesIdx = isNaN(mesNum) ? (new Date().getMonth()) : mesNum - 1;
  const mesNombre = MESES_NOMBRES[mesIdx] || 'Mes actual';

  const sub = document.getElementById('modal-selector-reporte-sub');
  if (sub) {
    sub.textContent = `Período evaluado: ${mesNombre} ${anio}`;
  }

  const modal = document.getElementById('modal-selector-tipo-reporte');
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}
window.abrirModalSelectorReportePdf = abrirModalSelectorReportePdf;

function ejecutarGeneracionReporte(tipo) {
  cerrarModal('modal-selector-tipo-reporte');
  generarReporteMensualPdf(window._reporteTargetMes, window._reporteTargetAnio, tipo);
}
window.ejecutarGeneracionReporte = ejecutarGeneracionReporte;

/**
 * Genera y descarga/imprime el informe del mes en formato PDF
 * @param {string} mesParam Código de mes '01' a '12' (opcional)
 * @param {string} anioParam Año '2026' (opcional)
 * @param {string} tipoReporte 'cliente' | 'ejecutivo' (si se omite, abre el selector modal)
 */
function generarReporteMensualPdf(mesParam, anioParam, tipoReporte = null) {
  if (!tipoReporte) {
    abrirModalSelectorReportePdf(mesParam, anioParam);
    return;
  }

  // 1. Determinar el mes seleccionado
  let mes = mesParam;
  if (!mes || mes === 'todos') {
    const selMes = document.getElementById('filtro-mes')?.value;
    const selMetr = document.getElementById('metricas-filtro-mes')?.value;
    mes = (selMes && selMes !== 'todos') ? selMes : ((selMetr && selMetr !== 'todos') ? selMetr : AppState.filtroMes);
  }
  if (!mes || mes === 'todos') {
    // Buscar el mes con mayor actividad registrada
    let maxAct = 0;
    let bestMes = '05'; // Default Mayo
    for (let m = 1; m <= 12; m++) {
      const cod = String(m).padStart(2, '0');
      let c = 0;
      Object.values(AppState.actividadesRegistradas).forEach(acts => {
        acts.forEach(a => {
          const d = String(a.fechaActividad || '');
          if (d.includes(`-${cod}-`) || d.includes(`/${cod}/`)) c++;
        });
      });
      if (c > maxAct) {
        maxAct = c;
        bestMes = cod;
      }
    }
    mes = bestMes;
  }

  const anio = anioParam || AppState.matrizAnio || '2026';
  const mesNum = parseInt(mes, 10);
  const mesIdx = isNaN(mesNum) ? 4 : mesNum - 1;
  const mesNombre = MESES_NOMBRES[mesIdx] || `Mes ${mes}`;
  const targetMesStr = String(mes).padStart(2, '0');

  // 2. Recopilar datos de sedes y tareas del mes
  const sedesData = [];
  const conteoTareas = {};
  const conteoPorOrganismo = {};
  let totalTareasMes = 0;
  let sedesMayor1000 = 0;
  let sedesMayor1000ConMed = 0;

  Object.values(AppState.establecimientos).forEach(est => {
    const acts = obtenerActividadesDeSede(est);
    const actsMes = acts.filter(a => {
      if (!a || !a.fechaActividad) return false;
      if (anio !== 'todos') {
        const aAnio = extraerAnioDeFecha(a.fechaActividad);
        if (aAnio && aAnio !== anio) return false;
      }
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      return mInfo && mInfo.mes === mesNum;
    });

    if (actsMes.length > 0) {
      const supNum = Number(est.superficie);
      if (supNum >= 1000) {
        sedesMayor1000++;
        const hasMed = acts.some(a => {
          const t = normalizarTipoActividad(a.tipoActividad);
          return t === 'medicion_pat' || t === 'medicion_ruido' || t === 'medicion_iluminacion';
        });
        if (hasMed) sedesMayor1000ConMed++;
      }

      actsMes.forEach(a => {
        totalTareasMes++;
        const tNorm = normalizarTipoActividad(a.tipoActividad);
        conteoTareas[tNorm] = (conteoTareas[tNorm] || 0) + 1;
      });

      const org = est.organismo || 'Sin Organismo';
      conteoPorOrganismo[org] = (conteoPorOrganismo[org] || 0) + 1;

      sedesData.push({
        est,
        acts: actsMes,
        ultimaFecha: actsMes[actsMes.length - 1].fechaActividad,
        preventor: actsMes.find(a => a.preventor)?.preventor || 'Lic. HyS Asignado'
      });
    }
  });

  // Ordenar sedes por Organismo y luego Nombre
  sedesData.sort((a, b) => {
    const orgComp = (a.est.organismo || '').localeCompare(b.est.organismo || '');
    if (orgComp !== 0) return orgComp;
    return (a.est.nombreEstablecimiento || '').localeCompare(b.est.nombreEstablecimiento || '');
  });

  const totalSedesVisitadas = sedesData.length;
  const pctMeta = Math.min(100, Math.round((totalSedesVisitadas / 30) * 100));
  const cumpleMeta = totalSedesVisitadas >= 30;
  const estadoMetaCls = cumpleMeta ? 'color:#0F4C5C;background:#E3EDEF;' : 'color:#A8470A;background:#FBEFE6;';

  const ahora = new Date();
  const fechaEmision = ahora.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' +
                       ahora.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  const fechaEmisionSoloFecha = ahora.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });

  // Filas tabla detallada de sedes
  let filasSedesHtml = '';
  if (sedesData.length === 0) {
    filasSedesHtml = `
      <tr>
        <td colspan="7" style="text-align:center;padding:24px;color:#5B6670;font-style:italic;">
          No se registraron visitas ni tareas técnicas en el mes de ${mesNombre} ${anio}.
        </td>
      </tr>
    `;
  } else {
    sedesData.forEach((item) => {
      const e = item.est;
      const nro = e.nroEstab ? String(e.nroEstab).padStart(3, '0') : '-';
      const sup = Number(e.superficie) > 0 ? Number(e.superficie).toLocaleString('es-AR') + ' m²' : 's/d';

      const tareasBadges = item.acts.map(a => {
        const cat = CATALOGO_ACTIVIDADES[normalizarTipoActividad(a.tipoActividad)] || CATALOGO_ACTIVIDADES[a.tipoActividad] || { codigo: 'DOC', nombre: a.tipoActividad };
        const cod = cat.codigo || 'DOC';
        let bg = '#E3EDEF';
        let col = '#0F4C5C';
        if (cod === 'CV') { bg = '#E0F2FE'; col = '#0369A1'; }
        else if (cod === 'AGUA_TOMA') { bg = '#DCFCE7'; col = '#15803D'; }
        else if (cod === 'AGUA_PROTOCOLO') { bg = '#DBEAFE'; col = '#1D4ED8'; }
        else if (cod.includes('ILUM')) { bg = '#FEF3C7'; col = '#B45309'; }
        else if (cod === 'PAT') { bg = '#FEF9C3'; col = '#854D0E'; }
        else if (cod === 'RUIDO') { bg = '#F3E8FF'; col = '#7E22CE'; }
        else if (cod === 'RGRL' || cod === 'RAR') { bg = '#DCFCE7'; col = '#166534'; }
        else if (cod.includes('886') || cod.includes('ERGO')) { bg = '#FEE2E2'; col = '#B91C1C'; }
        return `<span style="display:inline-block;background:${bg};color:${col};font-size:9.5px;font-weight:700;padding:2px 6px;border-radius:2px;margin:1px;border:1px solid ${col}25;">${cod}</span>`;
      }).join(' ');

      const fechaFmt = item.ultimaFecha ? formatearFechaDdmmaaa(item.ultimaFecha) : '-';

      filasSedesHtml += `
        <tr style="border-bottom:1px solid #E3E5E1;">
          <td style="padding:6px 8px;font-family:'IBM Plex Mono',monospace;font-size:10px;text-align:center;">${nro}</td>
          <td style="padding:6px 8px;">
            <strong>${escapeHtml(e.nombreEstablecimiento)}</strong>
            <div style="font-size:10px;color:#5B6670;">${escapeHtml(e.domicilio || '')}</div>
          </td>
          <td style="padding:6px 8px;font-size:10.5px;">${escapeHtml(e.organismo || '-')}</td>
          <td style="padding:6px 8px;font-size:10.5px;">${escapeHtml(e.localidad || '-')}</td>
          <td style="padding:6px 8px;text-align:right;font-family:'IBM Plex Mono',monospace;font-size:10px;">${sup}</td>
          <td style="padding:6px 8px;">${tareasBadges}</td>
          <td style="padding:6px 8px;font-family:'IBM Plex Mono',monospace;font-size:10px;white-space:nowrap;text-align:center;">${fechaFmt}</td>
        </tr>
      `;
    });
  }

  // Filas tabla de desglose por organismo
  let filasOrgHtml = '';
  Object.entries(conteoPorOrganismo).sort((a,b) => b[1] - a[1]).forEach(([org, cant]) => {
    const pct = totalSedesVisitadas > 0 ? ((cant / totalSedesVisitadas) * 100).toFixed(1) : 0;
    filasOrgHtml += `
      <tr style="border-bottom:1px solid #E3E5E1;">
        <td style="padding:5px 8px;"><strong>${escapeHtml(org)}</strong></td>
        <td style="padding:5px 8px;text-align:center;font-family:'IBM Plex Mono',monospace;font-weight:600;">${cant}</td>
        <td style="padding:5px 8px;text-align:right;font-family:'IBM Plex Mono',monospace;">${pct}%</td>
      </tr>
    `;
  });

  // Filas tabla de desglose por tarea
  let filasTareasHtml = '';
  Object.values(CATALOGO_ACTIVIDADES).forEach(cat => {
    const cant = conteoTareas[cat.id] || 0;
    if (cant > 0 || totalTareasMes > 0) {
      const pct = totalTareasMes > 0 ? ((cant / totalTareasMes) * 100).toFixed(1) : 0;
      filasTareasHtml += `
        <tr style="border-bottom:1px solid #E3E5E1;">
          <td style="padding:5px 8px;">${cat.icono || '📋'} ${escapeHtml(cat.nombre)}</td>
          <td style="padding:5px 8px;text-align:center;font-family:'IBM Plex Mono',monospace;font-weight:600;">${cat.codigo}</td>
          <td style="padding:5px 8px;text-align:center;font-family:'IBM Plex Mono',monospace;font-weight:600;">${cant}</td>
          <td style="padding:5px 8px;text-align:right;font-family:'IBM Plex Mono',monospace;">${pct}%</td>
        </tr>
      `;
    }
  });

  // Abrir ventana de impresión optimizada para PDF
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    mostrarToast('Habilitá los pop-ups en tu navegador para ver y descargar el reporte PDF.');
    return;
  }

  // ==================== OPCIÓN A: NOTA OFICIAL A CLIENTE (COLONIA SUIZA) ====================
  if (tipoReporte === 'cliente') {
    const logoCS = (window.ASSETS_REPORTE && window.ASSETS_REPORTE.logoColoniaSuiza) || 'assets/logo_colonia_suiza_trimmed.png';
    const contactoCS = (window.ASSETS_REPORTE && window.ASSETS_REPORTE.contactoColoniaSuiza) || 'assets/contacto_colonia_suiza_trimmed.png';
    const firmaImg = (window.ASSETS_REPORTE && window.ASSETS_REPORTE.firmaGuidoDragani) || 'assets/firma_guido_dragani_trimmed.png';

    const clienteHtml = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Nota a Cliente — ${mesNombre} ${anio} · Colonia Suiza</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 14mm 14mm 14mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #17202A;
      margin: 0;
      padding: 0;
      background: #F1F5F9;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page-sheet {
      max-width: 210mm;
      margin: 16px auto;
      background: #ffffff;
      padding: 16mm 18mm 18mm 18mm;
      box-shadow: 0 4px 18px rgba(0,0,0,0.08);
      border-radius: 3px;
    }
    @media print {
      body { background: #ffffff !important; }
      .page-sheet {
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }
      .no-print { display: none !important; }
      .report-table thead { display: table-header-group; }
      tr { page-break-inside: avoid; break-inside: avoid; }
      .bloque-firma { page-break-inside: avoid; break-inside: avoid; }
    }
    .print-layout {
      width: 100%;
      border-collapse: collapse;
      border: 0;
    }
    .print-layout > thead {
      display: table-header-group;
    }
    .print-layout > thead > tr > td,
    .print-layout > tbody > tr > td {
      padding: 0;
      border: 0;
      background: transparent;
      vertical-align: top;
    }
    .print-layout-header-cell {
      padding-bottom: 14px !important;
    }
    .report-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
      margin-top: 10px;
    }
    .report-table th {
      background: #0F4C5C;
      color: #ffffff;
      padding: 8px 8px;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      border: 1px solid #0B3D4A;
    }
    .report-table td {
      padding: 6px 8px;
      border: 1px solid #D5D8D3;
      vertical-align: middle;
      font-size: 10.5px;
    }
    .report-table tr:nth-child(even) td {
      background-color: #F8FAFC;
    }
  </style>
</head>
<body>
  <!-- Barra flotante de acciones -->
  <div class="no-print" style="position:fixed;top:14px;right:16px;z-index:9999;display:flex;gap:8px;background:rgba(15,76,92,0.95);padding:8px 12px;border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,0.25);">
    <button onclick="window.print()" style="background:#22C55E;color:#fff;border:none;padding:7px 14px;border-radius:4px;font-weight:700;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;">
      <i class="fa-solid fa-print"></i> Imprimir / Guardar como PDF
    </button>
    <button onclick="window.close()" style="background:#fff;color:#0F4C5C;border:none;padding:7px 12px;border-radius:4px;font-weight:600;font-size:12px;cursor:pointer;">
      Cerrar
    </button>
  </div>

  <div class="page-sheet">
    <table class="print-layout">
      <thead>
        <tr>
          <td class="print-layout-header-cell">
            <!-- Encabezado Membrete Oficial Colonia Suiza (repetido en cada hoja) -->
            <div style="display:flex;justify-content:space-between;align-items:center;width:100%;padding-bottom:12px;border-bottom:2px solid #0F4C5C;">
              <div style="display:flex;align-items:center;">
                <img src="${logoCS}" style="height:62px;width:auto;display:block;" alt="Colonia Suiza" />
              </div>
              <div style="display:flex;align-items:center;justify-content:flex-end;">
                <img src="${contactoCS}" style="height:46px;width:auto;display:block;" alt="Contacto Colonia Suiza" />
              </div>
            </div>
          </td>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;font-size:11.5px;color:#475569;">
              <span style="font-weight:700;color:#0F4C5C;text-transform:uppercase;letter-spacing:0.5px;">Gestión de Prevención y Seguridad Laboral</span>
              <span style="font-style:italic;">Buenos Aires · ${fechaEmisionSoloFecha}</span>
            </div>

    <!-- Cuerpo de la Nota Oficial -->
    <div style="font-size:13px;line-height:1.6;color:#1E293B;margin-bottom:16px;">
      <p style="margin:0 0 10px 0;font-weight:700;font-size:14px;">Estimado cliente:</p>
      <p style="margin:0 0 14px 0;">
        Por medio de la presente, nos dirigimos a usted con el fin de informarle la gestión de higiene y seguridad realizada en los Organismos que se detallan en <strong>${mesNombre} ${anio}</strong>.
      </p>

      <p style="margin:0 0 6px 0;font-weight:700;color:#0F4C5C;font-size:11.5px;text-transform:uppercase;letter-spacing:0.5px;">
        <i class="fa-solid fa-building-user" style="margin-right:4px;"></i> Empleadores incluídos:
      </p>
      <div style="background:#F8FAFC;border:1px solid #CBD5E1;border-left:4px solid #0F4C5C;padding:10px 14px;border-radius:2px;font-family:'IBM Plex Mono',monospace;font-size:11px;line-height:1.6;color:#334155;margin-bottom:16px;">
        <div>30707558691 UNIVERSIDAD AUTÓNOMA DE ENTRE RÍOS</div>
        <div>30681122334 MINISTERIO DE GOBIERNO Y TRABAJO DE LA PROVINCIA DE ENTRE RÍOS</div>
        <div>30712147829 ADMINISTRADORA TRIBUTARIA DE LA PROVINCIA DE ENTRE RÍOS</div>
        <div>30671208710 CAJA DE JUBILACIÓN Y PENSIONES ENTRE RÍOS</div>
        <div>30707404309 TRIBUNAL DE CUENTAS DE ENTRE RÍOS</div>
        <div>30710656890 DIRECCIÓN DE ADMINISTRACIÓN SECRETARÍA DE ENERGÍA</div>
        <div>30709064424 INSTITUTO DE CONTROL DE ALIMENTOS, MEDICAMENTOS Y BROMATOLOGÍA</div>
        <div>30707591885 ENTE DE PROMOCIÓN DE LA PRODUCCIÓN Y EL EMPLEO</div>
        <div>30671198081 JEFATURA DE POLICÍA DE LA PROVINCIA DE ENTRE RIOS</div>
        <div>30681125236 MINISTERIO DE SALUD DE ENTRE RÍOS</div>
      </div>

      <p style="margin:0 0 12px 0;">
        En el marco del plan anual de Higiene y Seguridad correspondiente a los 10 CUIT del Gobierno de la Provincia de Entre Ríos, se llevaron a cabo las siguientes acciones:
      </p>
    </div>

    <!-- Grilla detalle por sede -->
    <div style="margin-bottom:20px;">
      <table class="report-table">
        <thead>
          <tr>
            <th style="width:36px;text-align:center;">N.º</th>
            <th>Establecimiento / Domicilio</th>
            <th>Organismo</th>
            <th>Localidad</th>
            <th style="text-align:right;width:65px;">m²</th>
            <th>Tareas Realizadas</th>
            <th style="width:75px;text-align:center;">Fecha</th>
          </tr>
        </thead>
        <tbody>
          ${filasSedesHtml}
        </tbody>
      </table>
    </div>

    <!-- Bloque de Firma Oficial -->
    <div class="bloque-firma" style="margin-top:28px;display:flex;justify-content:flex-end;">
      <div style="text-align:center;min-width:240px;">
        <img src="${firmaImg}" style="max-height:85px;width:auto;display:block;margin:0 auto 4px auto;" alt="Firma Ing. Guido J. Dragani" />
        <div style="font-weight:700;font-size:13px;color:#0F172A;">Ing Guido J Dragani</div>
        <div style="font-size:11px;color:#475569;">Gerente de Prevención</div>
        <div style="font-size:11px;color:#475569;">Colonia Suiza</div>
      </div>
    </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <script>
    window.onload = function() {
      setTimeout(() => {
        window.print();
      }, 600);
    };
  <\/script>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(clienteHtml);
    printWindow.document.close();
    return;
  }

  // ==================== OPCIÓN B: REPORTE EJECUTIVO COMPLETO (IAPSER ART) ====================
  const reportHtml = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Reporte HyS — ${mesNombre} ${anio} · IAPSER ART</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 10mm;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #17202A;
      background: #E5E7EB;
      font-size: 11px;
      line-height: 1.4;
      padding-bottom: 40px;
    }
    .no-print {
      background: #17202A;
      color: #fff;
      padding: 10px 20px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 1000;
      box-shadow: 0 2px 8px rgba(0,0,0,0.15);
    }
    .btn {
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      padding: 6px 14px;
      border: 0;
      border-radius: 2px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn-print { background: #0F4C5C; color: #fff; }
    .btn-close { background: #fff; color: #17202A; }

    /* Contenedor de Hoja A4 estándar (210mm x 297mm) */
    .page-sheet {
      background: #fff;
      width: 210mm;
      min-height: 297mm;
      margin: 20px auto;
      padding: 14mm 12mm;
      box-shadow: 0 4px 14px rgba(0,0,0,0.12);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
    }

    .page-break-divider {
      text-align: center;
      margin: 10px 0;
      color: #5B6670;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.05em;
    }

    @media print {
      .no-print, .page-break-divider { display: none !important; }
      body {
        background: #fff !important;
        padding: 0 !important;
      }
      .page-sheet {
        width: 100% !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        page-break-after: always !important;
        break-after: page !important;
      }
      .page-sheet:last-child {
        page-break-after: auto !important;
        break-after: auto !important;
      }
      table.report-table thead {
        display: table-header-group !important;
      }
      table.report-table tr {
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
      .signatures {
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
    }

    .header-doc {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #17202A;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .kpis-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 16px;
    }
    .kpi-box {
      border: 1px solid #D5D8D3;
      padding: 10px 12px;
      background: #FAFAFA;
      border-radius: 2px;
    }
    .kpi-title {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      color: #5B6670;
    }
    .kpi-val {
      font-size: 22px;
      font-weight: 700;
      color: #17202A;
      margin-top: 2px;
    }
    .report-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10px;
      margin-top: 6px;
    }
    .report-table th {
      background: #F0F1EE;
      color: #17202A;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 9.5px;
      padding: 6px 8px;
      border-bottom: 1px solid #17202A;
      text-align: left;
    }
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 40px;
      margin-top: 30px;
      padding-top: 14px;
      page-break-inside: avoid;
    }
    .sig-line {
      border-top: 1px dashed #17202A;
      padding-top: 6px;
      text-align: center;
      font-size: 10.5px;
    }
    .page-footer {
      border-top: 1px solid #E3E5E1;
      padding-top: 8px;
      font-size: 9.5px;
      color: #5B6670;
      display: flex;
      justify-content: space-between;
      margin-top: 16px;
    }
  </style>
</head>
<body>

  <!-- Barra Superior de Control (Oculta al imprimir) -->
  <div class="no-print">
    <div>
      <strong>Informe Mensual HyS · ${mesNombre} ${anio}</strong>
      <span style="font-size:11px;opacity:0.8;margin-left:8px;">Diagramado con salto de página oficial para hoja A4</span>
    </div>
    <div style="display:flex;gap:8px;">
      <button class="btn btn-close" onclick="window.close()">✕ Cerrar</button>
      <button class="btn btn-print" onclick="window.print()">
        <i class="fa-solid fa-file-pdf"></i> Imprimir / Guardar como PDF
      </button>
    </div>
  </div>

  <!-- ==================== PÁGINA 1: RESUMEN EJECUTIVO Y MÉTRICAS ==================== -->
  <div class="page-sheet">
    <div>
      <!-- Encabezado Oficial -->
      <div class="header-doc">
        <div>
          <div style="font-size:12px;font-weight:700;color:#0F4C5C;letter-spacing:0.05em;text-transform:uppercase;">IAPSER ART · Prevención y Salud Laboral</div>
          <h1 style="font-size:20px;font-weight:700;margin:2px 0;color:#17202A;">Informe Ejecutivo de Cumplimiento HyS</h1>
          <div style="font-size:13px;color:#5B6670;font-weight:500;">
            Período: <strong style="color:#17202A;">${mesNombre.toUpperCase()} ${anio}</strong> · Seguimiento Operativo del Plan Anual de Visitas
          </div>
        </div>
        <div style="text-align:right;font-size:10.5px;color:#5B6670;">
          <div><strong>Legajo Digital HyS</strong></div>
          <div>Emisión: ${fechaEmision}</div>
          <div>Entre Ríos, Argentina</div>
        </div>
      </div>

      <!-- Franja de KPIs Principales -->
      <div class="kpis-grid">
        <div class="kpi-box">
          <div class="kpi-title">Sedes Visitadas</div>
          <div class="kpi-val">${totalSedesVisitadas}</div>
          <div style="font-size:10px;margin-top:4px;font-weight:600;padding:2px 4px;border-radius:2px;display:inline-block;${estadoMetaCls}">
            ${cumpleMeta ? '✓ Meta Cumplida (30 sedes)' : `Meta 30 sedes (${pctMeta}%)`}
          </div>
        </div>

        <div class="kpi-box">
          <div class="kpi-title">Tareas Realizadas</div>
          <div class="kpi-val">${totalTareasMes}</div>
          <div style="font-size:10px;color:#5B6670;margin-top:4px;">
            ${totalSedesVisitadas > 0 ? (totalTareasMes / totalSedesVisitadas).toFixed(1) : 0} tareas / sede
          </div>
        </div>

        <div class="kpi-box">
          <div class="kpi-title">Sedes > 1.000 m²</div>
          <div class="kpi-val">${sedesMayor1000}</div>
          <div style="font-size:10px;color:${sedesMayor1000ConMed === sedesMayor1000 ? '#0F4C5C' : '#A8470A'};margin-top:4px;font-weight:600;">
            ${sedesMayor1000ConMed} con mediciones completas
          </div>
        </div>

        <div class="kpi-box">
          <div class="kpi-title">Organismos con Visita</div>
          <div class="kpi-val">${Object.keys(conteoPorOrganismo).length}</div>
          <div style="font-size:10px;color:#5B6670;margin-top:4px;">
            Alcance provincial
          </div>
        </div>
      </div>

      <!-- Resumen en 2 Columnas: Tareas y Organismos -->
      <div style="display:grid;grid-template-columns:1.2fr 0.8fr;gap:16px;margin-bottom:18px;">
        
        <!-- Tabla de Tareas del Mes -->
        <div style="border:1px solid #D5D8D3;padding:10px 12px;border-radius:2px;background:#fff;">
          <h3 style="font-size:11px;font-weight:700;text-transform:uppercase;color:#17202A;margin-bottom:6px;border-bottom:1px solid #E3E5E1;padding-bottom:4px;">
            Actividades Técnicas Ejecutadas en el Mes
          </h3>
          <table class="report-table">
            <thead>
              <tr>
                <th>Actividad Técnica</th>
                <th style="text-align:center;">Cód.</th>
                <th style="text-align:center;">Cant.</th>
                <th style="text-align:right;">%</th>
              </tr>
            </thead>
            <tbody>
              ${filasTareasHtml}
            </tbody>
          </table>
        </div>

        <!-- Tabla por Organismo -->
        <div style="border:1px solid #D5D8D3;padding:10px 12px;border-radius:2px;background:#fff;">
          <h3 style="font-size:11px;font-weight:700;text-transform:uppercase;color:#17202A;margin-bottom:6px;border-bottom:1px solid #E3E5E1;padding-bottom:4px;">
            Distribución por Organismo
          </h3>
          <table class="report-table">
            <thead>
              <tr>
                <th>Organismo</th>
                <th style="text-align:center;">Sedes</th>
                <th style="text-align:right;">%</th>
              </tr>
            </thead>
            <tbody>
              ${filasOrgHtml}
            </tbody>
          </table>
        </div>

      </div>

      <!-- Dictamen Ejecutivo del Período -->
      <div style="border:1px solid #D5D8D3;background:#F7F8F6;padding:12px 14px;border-radius:2px;">
        <h4 style="font-size:11px;font-weight:700;text-transform:uppercase;color:#0F4C5C;margin-bottom:4px;">
          <i class="fa-solid fa-circle-check" style="margin-right:4px;"></i> Estado General de Cumplimiento del Período
        </h4>
        <p style="font-size:10.5px;color:#17202A;line-height:1.45;">
          En el período <strong>${mesNombre} ${anio}</strong> se concretaron <strong>${totalSedesVisitadas} visitas</strong> en establecimientos oficiales con un total de <strong>${totalTareasMes} tareas técnicas</strong> ejecutadas (constancias de visita, relevamientos de riesgos laborales, protocolos de agua, mediciones de puesta a tierra, ruido e iluminación). 
          ${cumpleMeta ? 'El plan operativo mensual alcanza el rango de cumplimiento previsto (meta de 25 a 30 sedes).' : `El mes registra un grado de avance del ${pctMeta}% sobre el piso objetivo de 25 sedes mensuales.`}
        </p>
      </div>

    </div>

    <!-- Pie institucional Página 1 -->
    <div class="page-footer">
      <span>Sistema Legajo Digital HyS — IAPSER ART · Resumen Ejecutivo y Métricas Mensuales</span>
      <span style="font-weight:600;">Página 1 de 2</span>
    </div>
  </div>

  <div class="page-break-divider no-print">
    <i class="fa-solid fa-scissors" style="margin-right:6px;"></i> SALTO DE PÁGINA A4 (PÁGINA 2 A CONTINUACIÓN)
  </div>

  <!-- ==================== PÁGINA 2: NÓMINA DETALLADA Y FIRMAS OFICIALES ==================== -->
  <div class="page-sheet">
    <div>
      <!-- Encabezado de Continuación -->
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1.5px solid #17202A;padding-bottom:8px;margin-bottom:14px;">
        <div>
          <div style="font-size:10px;font-weight:700;color:#0F4C5C;text-transform:uppercase;">IAPSER ART · Legajo Digital HyS</div>
          <h2 style="font-size:14px;font-weight:700;margin:1px 0;color:#17202A;">
            Nómina Detallada de Establecimientos Relevados (${totalSedesVisitadas} sedes)
          </h2>
        </div>
        <div style="text-align:right;font-size:10.5px;color:#5B6670;">
          <span>Período: <strong>${mesNombre.toUpperCase()} ${anio}</strong></span>
        </div>
      </div>

      <!-- Tabla Detallada con Salto de Página Controlado -->
      <div style="border:1px solid #D5D8D3;background:#fff;border-radius:2px;">
        <table class="report-table">
          <thead>
            <tr>
              <th style="width:35px;">N.º</th>
              <th>Establecimiento / Domicilio</th>
              <th>Organismo</th>
              <th>Localidad</th>
              <th style="text-align:right;width:60px;">m²</th>
              <th>Tareas Realizadas</th>
              <th style="width:70px;">Fecha</th>
            </tr>
          </thead>
          <tbody>
            ${filasSedesHtml}
          </tbody>
        </table>
      </div>

      <!-- Firmas Oficiales al pie de la nómina -->
      <div class="signatures">
        <div class="sig-line">
          <strong>Lic. Responsable HyS / Preventor Actuante</strong><br>
          <span style="color:#5B6670;font-size:9.5px;">Colegio de Profesionales HyS de Entre Ríos</span>
        </div>
        <div class="sig-line">
          <strong>Gerencia Técnica / Coordinación de Prevención</strong><br>
          <span style="color:#5B6670;font-size:9.5px;">IAPSER ART</span>
        </div>
      </div>
    </div>

    <!-- Pie institucional Página 2 -->
    <div class="page-footer">
      <span>Sistema Legajo Digital HyS — Cumplimiento Ley 19.587 · Dec. 351/79 · Res. SRT 900/15, 85/12, 84/12, 886/15</span>
      <span style="font-weight:600;">Página 2 de 2</span>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(() => {
        window.print();
      }, 600);
    };
  <\/script>
</body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(reportHtml);
  printWindow.document.close();
}
window.generarReporteMensualPdf = generarReporteMensualPdf;
window.generarReporteClientePdf = (mes, anio) => generarReporteMensualPdf(mes, anio, 'cliente');
window.generarReporteEjecutivoPdf = (mes, anio) => generarReporteMensualPdf(mes, anio, 'ejecutivo');

function actualizarSelectorMesesSedes() {
  const selectSedes = document.getElementById('filtro-mes');
  const selectMetricas = document.getElementById('metricas-filtro-mes');
  const anio = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
  const currentSedesVal = selectSedes ? selectSedes.value : (AppState.filtroMes || 'todos');
  const currentMetricasVal = selectMetricas ? selectMetricas.value : 'ciclo';

  // Contar sedes únicas con actividades para cada mes en el año evaluado
  const sedesPorMes = {
    '01': 0, '02': 0, '03': 0, '04': 0, '05': 0, '06': 0,
    '07': 0, '08': 0, '09': 0, '10': 0, '11': 0, '12': 0
  };
  let sedesConActAnio = 0;

  // Mapa estricto por año y mes 'YYYY-MM' para el panel de métricas del Plan Anual
  const sedesPorMesAnio = {};
  const sedesVistasEnCiclo = new Set();

  Object.values(AppState.establecimientos).forEach(e => {
    const acts = obtenerActividadesDeSede(e);
    const actsAnio = acts.filter(a => {
      if (anio === 'todos') return true;
      const anioAct = extraerAnioDeFecha(a.fechaActividad);
      return anioAct === anio;
    });

    if (actsAnio.length > 0) {
      sedesConActAnio++;
    }

    const mesesVistosParaSede = new Set();
    actsAnio.forEach(a => {
      const mInfo = parsearAnioMesCliente(a.fechaActividad);
      if (mInfo && mInfo.mes) {
        const mCod = (mInfo.mes < 10 ? '0' : '') + mInfo.mes;
        mesesVistosParaSede.add(mCod);
      }
    });

    mesesVistosParaSede.forEach(mCod => {
      if (sedesPorMes[mCod] !== undefined) {
        sedesPorMes[mCod]++;
      }
    });

    // Mapeo exhaustivo por clave compuesta YYYY-MM
    acts.forEach(a => {
      const fInfo = extraerMesAnioActividad(a);
      if (fInfo.key) {
        if (!sedesPorMesAnio[fInfo.key]) sedesPorMesAnio[fInfo.key] = new Set();
        sedesPorMesAnio[fInfo.key].add(e.id);
      }
      if ((fInfo.anio === 2026 && fInfo.mes >= 9) || (fInfo.anio === 2027 && fInfo.mes <= 4)) {
        sedesVistasEnCiclo.add(e.id);
      }
    });
  });

  if (selectSedes) {
    selectSedes.innerHTML = '';
    const optTodos = document.createElement('option');
    optTodos.value = 'todos';
    optTodos.textContent = `Todo el año (${sedesConActAnio} sedes con visitas)`;
    if (currentSedesVal === 'todos') optTodos.selected = true;
    selectSedes.appendChild(optTodos);

    for (let m = 1; m <= 12; m++) {
      const mCod = (m < 10 ? '0' : '') + m;
      const count = sedesPorMes[mCod] || 0;
      const opt = document.createElement('option');
      opt.value = mCod;
      opt.textContent = `${mCod} - ${MESES_NOMBRES[m - 1]} (${count} ${count === 1 ? 'sede' : 'sedes'})`;
      if (mCod === currentSedesVal) opt.selected = true;
      selectSedes.appendChild(opt);
    }
  }

  if (selectMetricas) {
    selectMetricas.innerHTML = '';
    const cantCiclo = sedesVistasEnCiclo.size;
    const optCiclo = document.createElement('option');
    optCiclo.value = 'ciclo';
    optCiclo.textContent = `🗓️ Ciclo Plan (Sep 26 – Abr 27) [Oficial] (${cantCiclo} sedes intervenidas)`;
    if (currentMetricasVal === 'ciclo') optCiclo.selected = true;
    selectMetricas.appendChild(optCiclo);

    // Meses del Plan Oficial (Sep 2026 – Abr 2027 inclusive)
    const optGroupCiclo = document.createElement('optgroup');
    optGroupCiclo.label = 'Meses del Plan Oficial (Sep 2026 – Abr 2027 inclusive)';
    CICLO_MESES_ANUAL.forEach(mObj => {
      const count = sedesPorMesAnio[mObj.key] ? sedesPorMesAnio[mObj.key].size : 0;
      const opt = document.createElement('option');
      opt.value = mObj.key;
      const sufijo = (mObj.key === '2026-09') ? ' (Inicio de Plan)' : '';
      opt.textContent = `${mObj.label} - ${mObj.nombre} ${mObj.anio}${sufijo} (${count} ${count === 1 ? 'sede' : 'sedes'})`;
      if (mObj.key === currentMetricasVal || mObj.cod === currentMetricasVal) opt.selected = true;
      optGroupCiclo.appendChild(opt);
    });
    selectMetricas.appendChild(optGroupCiclo);

    // Relevamientos previos 2026 (Pre-Plan Oficial)
    const optGroupPrev = document.createElement('optgroup');
    optGroupPrev.label = 'Relevamientos Previos 2026 (Pre-Plan Sep 2026)';
    MESES_PREVIOS_2026.forEach(mObj => {
      const count = sedesPorMesAnio[mObj.key] ? sedesPorMesAnio[mObj.key].size : 0;
      const opt = document.createElement('option');
      opt.value = mObj.key;
      opt.textContent = `${mObj.label} - ${mObj.nombre} ${mObj.anio} (${count} ${count === 1 ? 'sede' : 'sedes'})`;
      if (mObj.key === currentMetricasVal) opt.selected = true;
      optGroupPrev.appendChild(opt);
    });

    const optAnioCompleto = document.createElement('option');
    optAnioCompleto.value = '2026_completo';
    optAnioCompleto.textContent = `📅 Año Calendario 2026 Completo (${sedesConActAnio} sedes intervenidas)`;
    if (currentMetricasVal === '2026_completo' || currentMetricasVal === 'todos') optAnioCompleto.selected = true;
    optGroupPrev.appendChild(optAnioCompleto);

    selectMetricas.appendChild(optGroupPrev);
  }
  actualizarChipSedesConGestion();
}
window.actualizarSelectorMesesSedes = actualizarSelectorMesesSedes;

/**
 * Calcula la cantidad de sedes únicas con gestión técnica en un mes determinado
 */
function calcularSedesConGestionMes(targetMes, anio = '2026') {
  const anioFiltro = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || anio || '2026').trim();
  let count = 0;
  const isTodos = !targetMes || targetMes === 'todos';
  const tMesNum = isTodos ? null : parseInt(targetMes, 10);

  Object.values(AppState.establecimientos).forEach(e => {
    const acts = obtenerActividadesDeSede(e);
    if (isTodos) {
      const tieneEnAnio = acts.some(a => {
        if (!a || !a.fechaActividad) return false;
        if (anioFiltro !== 'todos') {
          const aAnio = extraerAnioDeFecha(a.fechaActividad);
          if (aAnio && aAnio !== anioFiltro) return false;
        }
        return true;
      });
      if (tieneEnAnio || (anioFiltro === 'todos' && e.data)) count++;
    } else {
      const tieneEnMes = acts.some(a => {
        if (!a || !a.fechaActividad) return false;
        if (anioFiltro !== 'todos') {
          const aAnio = extraerAnioDeFecha(a.fechaActividad);
          if (aAnio && aAnio !== anioFiltro) return false;
        }
        const mInfo = parsearAnioMesCliente(a.fechaActividad);
        return mInfo && mInfo.mes === tMesNum;
      });
      if (tieneEnMes) count++;
    }
  });

  return count;
}
window.calcularSedesConGestionMes = calcularSedesConGestionMes;

/**
 * Actualiza el chip visual de sedes con gestión situado junto al filtro de mes
 */
function actualizarChipSedesConGestion() {
  const badgeEl = document.getElementById('badge-sedes-gestion-mes');
  const txtEl = document.getElementById('badge-sedes-gestion-mes-txt');
  if (!badgeEl && !txtEl) return;

  const mesVal = AppState.filtroMes || 'todos';
  const count = calcularSedesConGestionMes(mesVal);
  const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  if (mesVal && mesVal !== 'todos') {
    const idx = parseInt(mesVal, 10) - 1;
    const mesNom = (idx >= 0 && idx < 12) ? meses[idx] : mesVal;
    if (txtEl) txtEl.textContent = `${count} ${count === 1 ? 'sede' : 'sedes'} con gestión (${mesNom})`;
    if (badgeEl) {
      badgeEl.title = `${count} establecimientos con actividades HyS registradas en ${mesNom}`;
      badgeEl.style.display = 'inline-flex';
      badgeEl.style.background = count > 0 ? '#E3EDEF' : '#FBEFE6';
      badgeEl.style.borderColor = count > 0 ? '#C9D6DA' : '#EED4C2';
      badgeEl.style.color = count > 0 ? '#0F4C5C' : '#A8470A';
    }
  } else {
    if (txtEl) txtEl.textContent = `${count} sedes con gestión en el año`;
    if (badgeEl) {
      badgeEl.title = `${count} establecimientos con actividades HyS registradas en todo el año`;
      badgeEl.style.display = 'inline-flex';
      badgeEl.style.background = '#F0F1EE';
      badgeEl.style.borderColor = '#D5D8D3';
      badgeEl.style.color = '#2C3E50';
    }
  }
}
window.actualizarChipSedesConGestion = actualizarChipSedesConGestion;

function cambiarFiltroAnioGlobal(anio) {
  AppState.matrizAnio = anio;
  const titleEl = document.getElementById('header-titulo-vista');
  if (titleEl && titleEl.textContent.includes('Sedes')) {
    titleEl.textContent = `Sedes · Plan ${anio}`;
  }
  actualizarSelectorMesesSedes();
  actualizarKPIsPlanMaqueta();
  renderListaEstablecimientos();
  if (document.getElementById('vista-metricas') && document.getElementById('vista-metricas').style.display !== 'none') {
    renderVistaMetricasMaqueta();
  }
}
window.cambiarFiltroAnioGlobal = cambiarFiltroAnioGlobal;


window.guardarRegistroActividad = guardarActividadYSubir;

// ==================== PANEL FICHA DE SEDE (COLAPSABLE / DESPLEGABLE) ====================
function abrirPanelFichaSede() {
  const panel = document.getElementById('panel-ficha-sede');
  const btnToggle = document.getElementById('btn-toggle-ficha');
  if (panel) {
    panel.classList.remove('collapsed');
    panel.style.display = '';
  }
  if (btnToggle) {
    btnToggle.style.display = 'none';
  }
}
window.abrirPanelFichaSede = abrirPanelFichaSede;

function cerrarPanelFichaSede() {
  const panel = document.getElementById('panel-ficha-sede');
  const btnToggle = document.getElementById('btn-toggle-ficha');
  if (panel) {
    panel.classList.add('collapsed');
  }
  if (btnToggle && AppState.establecimientoSeleccionado) {
    btnToggle.style.display = 'inline-flex';
  }
}
window.cerrarPanelFichaSede = cerrarPanelFichaSede;

function togglePanelFichaSede() {
  const panel = document.getElementById('panel-ficha-sede');
  if (!panel) return;
  if (panel.classList.contains('collapsed')) {
    abrirPanelFichaSede();
  } else {
    cerrarPanelFichaSede();
  }
}
window.togglePanelFichaSede = togglePanelFichaSede;

// ==================== MENÚ DESPLEGABLE DE FALTANTES & CHIPS ACTIVOS ====================
function toggleDropdownFaltantes(e) {
  if (e) {
    e.stopPropagation();
    e.preventDefault();
  }
  const menu = document.getElementById('dropdown-faltantes-menu');
  if (menu) {
    menu.classList.toggle('open');
  }
}
window.toggleDropdownFaltantes = toggleDropdownFaltantes;

function toggleFiltroFaltanteCheckbox(tipo, valOrElement) {
  if (!AppState.filtrosFaltantes) {
    AppState.filtrosFaltantes = new Set();
  }
  const isChecked = typeof valOrElement === 'boolean' ? valOrElement : Boolean(valOrElement && valOrElement.checked);
  if (isChecked) {
    AppState.filtrosFaltantes.add(tipo);
  } else {
    AppState.filtrosFaltantes.delete(tipo);
  }
  renderChipsFiltrosActivos();
  renderListaEstablecimientos();
}
window.toggleFiltroFaltanteCheckbox = toggleFiltroFaltanteCheckbox;

function removerFiltroActivo(tipo) {
  if (tipo === 'texto') {
    AppState.filtroTexto = '';
    const input = document.getElementById('buscar-establecimiento');
    if (input) input.value = '';
  } else if (tipo === 'organismo') {
    AppState.filtroOrganismo = '';
    const sel = document.getElementById('filtro-organismo');
    if (sel) sel.value = '';
  } else if (tipo === 'localidad') {
    AppState.filtroLocalidad = '';
    const sel = document.getElementById('filtro-localidad');
    if (sel) sel.value = '';
  } else if (tipo === 'superficie') {
    AppState.filtroSuperficie = '';
    const sel = document.getElementById('filtro-superficie');
    if (sel) sel.value = '';
  } else if (tipo === 'estado') {
    AppState.filtroEstadoActividad = 'todos';
    AppState.filtroSoloConActividad = false;
    const sel = document.getElementById('filtro-estado-actividad');
    if (sel) sel.value = 'todos';
  } else if (tipo === 'mes') {
    AppState.filtroMes = 'todos';
    const sel = document.getElementById('filtro-mes');
    if (sel) sel.value = 'todos';
  } else if (tipo && tipo.startsWith('faltante:')) {
    const fId = tipo.replace('faltante:', '');
    if (AppState.filtrosFaltantes) {
      AppState.filtrosFaltantes.delete(fId);
    }
    const chk = document.getElementById('chk-faltante-' + fId);
    if (chk) chk.checked = false;
  }
  renderChipsFiltrosActivos();
  renderListaEstablecimientos();
}
window.removerFiltroActivo = removerFiltroActivo;

function limpiarTodosLosFiltros() {
  AppState.filtroTexto = '';
  AppState.filtroOrganismo = '';
  AppState.filtroLocalidad = '';
  AppState.filtroSuperficie = '';
  AppState.filtroEstadoActividad = 'todos';
  AppState.filtroSoloConActividad = false;
  AppState.filtroMes = 'todos';
  if (AppState.filtrosFaltantes) {
    AppState.filtrosFaltantes.clear();
  }
  
  // Sincronizar inputs del DOM
  const sInput = document.getElementById('buscar-establecimiento');
  if (sInput) sInput.value = '';
  const oSel = document.getElementById('filtro-organismo');
  if (oSel) oSel.value = '';
  const lSel = document.getElementById('filtro-localidad');
  if (lSel) lSel.value = '';
  const supSel = document.getElementById('filtro-superficie');
  if (supSel) supSel.value = '';
  const eSel = document.getElementById('filtro-estado-actividad');
  if (eSel) eSel.value = 'todos';
  const mSel = document.getElementById('filtro-mes');
  if (mSel) mSel.value = 'todos';

  // Desmarcar todos los checks del dropdown faltantes
  ['pat', 'ruido', 'ilum', 'rgrl', 'rar', 'visita', 'agua'].forEach(k => {
    const chk = document.getElementById('chk-faltante-' + k);
    if (chk) chk.checked = false;
  });

  renderChipsFiltrosActivos();
  renderListaEstablecimientos();
}
window.limpiarTodosLosFiltros = limpiarTodosLosFiltros;

function renderChipsFiltrosActivos() {
  const container = document.getElementById('contenedor-chips-filtros-activos');
  if (!container) return;

  const chips = [];

  if (AppState.filtroTexto && AppState.filtroTexto.trim()) {
    chips.push({ id: 'texto', label: `Texto: "${AppState.filtroTexto.trim()}"` });
  }
  if (AppState.filtroOrganismo) {
    chips.push({ id: 'organismo', label: `Organismo: ${AppState.filtroOrganismo}` });
  }
  if (AppState.filtroLocalidad) {
    chips.push({ id: 'localidad', label: `Localidad: ${AppState.filtroLocalidad}` });
  }
  if (AppState.filtroSuperficie) {
    const lbl = AppState.filtroSuperficie === 'mas_1000' ? '> 1.000 m²' : (AppState.filtroSuperficie === 'menor_1000' ? '< 1.000 m²' : 'Sin dato');
    chips.push({ id: 'superficie', label: `Sup: ${lbl}` });
  }
  if (AppState.filtroEstadoActividad && AppState.filtroEstadoActividad !== 'todos') {
    const lbl = AppState.filtroEstadoActividad === 'con_actividad' ? 'Con actividad (≥ 1)' : 'Sin actividad (0)';
    chips.push({ id: 'estado', label: `Estado: ${lbl}` });
  }
  if (AppState.filtroMes && AppState.filtroMes !== 'todos') {
    const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    const idx = parseInt(AppState.filtroMes, 10) - 1;
    const mesNom = (idx >= 0 && idx < 12) ? meses[idx] : AppState.filtroMes;
    const cantGestion = calcularSedesConGestionMes(AppState.filtroMes);
    chips.push({ id: 'mes', label: `Mes: ${mesNom} (${cantGestion} con gestión)` });
  }
  if (AppState.filtrosFaltantes && AppState.filtrosFaltantes.size > 0) {
    const nombresFaltantes = {
      pat: 'Falta PAT',
      ruido: 'Falta Ruido',
      ilum: 'Falta Ilum.',
      rgrl: 'Falta RGRL',
      rar: 'Falta RAR',
      visita: 'Falta Visita (CV)',
      informe: 'Falta Informe Fotográfico',
      agua: 'Falta Agua'
    };
    AppState.filtrosFaltantes.forEach(f => {
      chips.push({ id: 'faltante:' + f, label: nombresFaltantes[f] || `Falta ${f}` });
    });
  }

  // Actualizar badge en botón de dropdown faltantes
  const badgeDropdown = document.getElementById('badge-cuenta-faltantes');
  if (badgeDropdown) {
    const cantFalt = AppState.filtrosFaltantes ? AppState.filtrosFaltantes.size : 0;
    if (cantFalt > 0) {
      badgeDropdown.textContent = cantFalt;
      badgeDropdown.style.display = 'inline-flex';
    } else {
      badgeDropdown.style.display = 'none';
    }
  }

  if (chips.length === 0) {
    container.innerHTML = '';
    container.style.display = 'none';
    return;
  }

  container.style.display = 'flex';
  let html = '';
  chips.forEach(c => {
    html += `
      <span class="chip-filtro-activo">
        <span>${escapeHtml(c.label)}</span>
        <button type="button" class="chip-filtro-btn-remove" onclick="removerFiltroActivo('${c.id}')" title="Quitar este filtro">✕</button>
      </span>
    `;
  });

  html += `
    <button type="button" class="btn-limpiar-todos-filtros" onclick="limpiarTodosLosFiltros()" title="Restablecer todos los filtros">
      <i class="fa-solid fa-rotate-left"></i> Limpiar filtros
    </button>
  `;

  container.innerHTML = html;
}
window.renderChipsFiltrosActivos = renderChipsFiltrosActivos;

// Cerrar dropdown de faltantes al hacer clic fuera
document.addEventListener('click', function(e) {
  const menu = document.getElementById('dropdown-faltantes-menu');
  const btn = document.getElementById('btn-dropdown-faltantes');
  if (menu && menu.classList.contains('open')) {
    if (!menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
      menu.classList.remove('open');
    }
  }
});

// ==================== EXPORTACIÓN Y DESCARGA EN LOTE .ZIP ====================

/**
 * Dispara la descarga en el navegador y muestra el modal de confirmación con links directos
 */
function procesarRespuestaZip(json, contextoLabel) {
  if (json.multiPart && Array.isArray(json.partes)) {
    mostrarToast(`✓ Paquete grande (${json.cantArchivos} archivos). Descargando ${json.partes.length} volúmenes ZIP...`);
    json.partes.forEach((p, idx) => {
      setTimeout(() => {
        const link = document.createElement('a');
        link.href = p.downloadUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.download = p.fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }, idx * 700);
    });
  } else if (json.downloadUrl) {
    mostrarToast(`✓ Paquete ZIP generado (${json.cantArchivos} archivos, ${json.tamanoMb} MB). Iniciando descarga...`);
    const link = document.createElement('a');
    link.href = json.downloadUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.download = json.fileName || 'Informes_HyS_IAPSER.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
  mostrarModalResultadoZip(json, contextoLabel);
}

/**
 * Muestra el modal con el detalle del ZIP generado y botones directos de descarga y Drive
 */
function mostrarModalResultadoZip(json, contextoLabel) {
  const modal = document.getElementById('modal-resultado-zip');
  const sub = document.getElementById('zip-modal-subtitulo');
  const body = document.getElementById('zip-modal-body');
  if (!modal || !body) return;

  if (sub) {
    sub.textContent = contextoLabel || 'Archivo comprimido generado en Google Drive';
  }

  const archivos = (json.multiPart && Array.isArray(json.partes))
    ? json.partes
    : [{
        fileName: json.fileName || 'Informes_HyS_IAPSER.zip',
        downloadUrl: json.downloadUrl,
        viewUrl: json.viewUrl,
        cantArchivos: json.cantArchivos,
        tamanoMb: json.tamanoMb
      }];

  body.innerHTML = archivos.map((item, idx) => `
    <div style="background:#F7F8F6;border:1px solid var(--border-table);border-radius:4px;padding:12px 14px;display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
        <div>
          <div style="font-weight:700;font-size:13px;color:var(--text-main);word-break:break-all;">
            <i class="fa-solid fa-file-zipper" style="color:#0F4C5C;margin-right:6px;"></i>${escapeHtml(item.fileName || ('Paquete_' + (idx + 1) + '.zip'))}
          </div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">
            ${item.cantArchivos || 0} archivo(s) incluidos${item.tamanoMb ? ` · ${item.tamanoMb} MB` : ''}
          </div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${item.downloadUrl ? `
          <a href="${item.downloadUrl}" target="_blank" rel="noopener noreferrer" download="${escapeHtml(item.fileName || 'Informes_HyS_IAPSER.zip')}" class="btn-action-primary" style="text-decoration:none;font-size:12px;padding:6px 12px;">
            <i class="fa-solid fa-download"></i> Descargar ZIP en tu PC
          </a>
        ` : ''}
        ${item.viewUrl ? `
          <a href="${item.viewUrl}" target="_blank" rel="noopener noreferrer" class="chip" style="text-decoration:none;font-size:12px;padding:6px 12px;font-weight:600;color:#0F4C5C;">
            <i class="fa-brands fa-google-drive"></i> Ver en Google Drive
          </a>
        ` : ''}
      </div>
    </div>
  `).join('');

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.mostrarModalResultadoZip = mostrarModalResultadoZip;

/**
 * Descarga el paquete ZIP de documentos del mes actualmente seleccionado
 */
async function descargarZipMesSeleccionado() {
  const btn = document.getElementById('btn-descargar-zip-mes');
  const filtroOriginal = AppState.filtroMes;
  let mesVal = filtroOriginal;
  if (!mesVal || mesVal === 'todos') {
    mesVal = '09'; // Default septiembre si está en 'todos'
  }
  const anioVal = (document.getElementById('filtro-anio-global')?.value || AppState.matrizAnio || '2026').trim();
  const mesIdx = parseInt(mesVal, 10) - 1;
  const mesNombre = (MESES_NOMBRES && MESES_NOMBRES[mesIdx]) ? MESES_NOMBRES[mesIdx] : mesVal;
  const contextoLabel = (!filtroOriginal || filtroOriginal === 'todos')
    ? `Período: ${mesNombre} ${anioVal} (por defecto al estar en "Todo el año")`
    : `Período: ${mesNombre} ${anioVal}`;

  const originalHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Generando ZIP...`;
  }

  mostrarToast(`Generando archivo ZIP de ${mesNombre} ${anioVal} en Google Drive...`);

  try {
    const webhookUrl = getWebhookUrl();
    const url = `${webhookUrl}?action=generar_zip_mes&mes=${encodeURIComponent(mesVal)}&anio=${encodeURIComponent(anioVal)}`;
    const res = await fetch(url);
    const json = await res.json();

    if (json && json.status === 'success') {
      procesarRespuestaZip(json, contextoLabel);
    } else if (json && json.status === 'empty') {
      mostrarToast(`ℹ️ ${json.message || 'No se encontraron documentos en este mes para comprimir.'}`);
    } else {
      mostrarToast(`⚠️ Error al generar el archivo ZIP: ${(json && json.message) || 'Intente nuevamente.'}`);
    }
  } catch(err) {
    console.error('Error al descargar ZIP:', err);
    mostrarToast('⚠️ Ocurrió un error al contactar al servidor para generar el ZIP.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}
window.descargarZipMesSeleccionado = descargarZipMesSeleccionado;

/**
 * Descarga el paquete ZIP para una clave de mes específica (ej: '2026-09') desde el modal
 */
async function descargarZipMesClave(monthKey, btnEl) {
  let anio = '2026';
  let mes = '09';
  const clean = String(monthKey || '').trim();

  if (clean.includes('-')) {
    const parts = clean.split('-');
    anio = parts[0];
    mes = parts[1];
  } else if (clean.length === 6) {
    anio = clean.substring(0, 4);
    mes = clean.substring(4, 6);
  } else {
    mes = clean;
  }

  const originalHtml = btnEl ? btnEl.innerHTML : '';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i>`;
  }

  mostrarToast(`Generando ZIP para el período ${mes}/${anio} en Drive...`);

  try {
    const webhookUrl = getWebhookUrl();
    const url = `${webhookUrl}?action=generar_zip_mes&mes=${encodeURIComponent(mes)}&anio=${encodeURIComponent(anio)}`;
    const res = await fetch(url);
    const json = await res.json();

    if (json && json.status === 'success') {
      procesarRespuestaZip(json, `Período: ${mes}/${anio}`);
    } else if (json && json.status === 'empty') {
      mostrarToast(`ℹ️ No hay documentos registrados para ${mes}/${anio}.`);
    } else {
      mostrarToast(`⚠️ Error al generar ZIP.`);
    }
  } catch(err) {
    console.error('Error al generar ZIP mensual:', err);
    mostrarToast('⚠️ Error al generar el archivo ZIP.');
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = originalHtml;
    }
  }
}
window.descargarZipMesClave = descargarZipMesClave;

/**
 * Descarga el paquete ZIP con todos los documentos técnicos de la sede actualmente seleccionada
 */
async function descargarZipSedeActual() {
  const est = AppState.establecimientoSeleccionado;
  if (!est) {
    mostrarToast('Seleccioná primero un establecimiento para descargar su legajo.');
    return;
  }

  mostrarToast(`Generando paquete ZIP para la sede ${est.nombreEstablecimiento}...`);

  try {
    const webhookUrl = getWebhookUrl();
    const url = `${webhookUrl}?action=generar_zip_sede&estId=${encodeURIComponent(est.id || '')}&nroEstab=${encodeURIComponent(est.nroEstab || '')}&organismo=${encodeURIComponent(est.organismo || '')}&nombreEstab=${encodeURIComponent(est.nombreEstablecimiento || '')}`;
    const res = await fetch(url);
    const json = await res.json();

    if (json && json.status === 'success' && json.downloadUrl) {
      procesarRespuestaZip(json, `Sede: ${est.nombreEstablecimiento || est.id}`);
    } else if (json && json.status === 'empty') {
      mostrarToast(`ℹ️ Esta sede aún no tiene documentos técnicos para comprimir.`);
    } else {
      mostrarToast(`⚠️ Error al generar ZIP de la sede.`);
    }
  } catch(err) {
    console.error('Error al generar ZIP de sede:', err);
    mostrarToast('⚠️ Error al generar archivo ZIP de la sede.');
  }
}
window.descargarZipSedeActual = descargarZipSedeActual;

// =========================================================
// MÓDULO DE LOGÍSTICA & BUSINESS INTELLIGENCE TERRITORIAL
// =========================================================

/**
 * Evalúa el estado operativo de 1ª Visita y criticidad por superficie según los
 * lineamientos oficiales de gestión operativa:
 * - Nomenclatura oficial: CV, RGRL, RAR, FOTOGRAFICO, AGUA, ILUMINACION, RUIDO, PAT, ERGONOMIA, CARGA_FUEGO, CAPACITACION.
 * - En la 1ª visita se realiza el relevamiento in situ integral y la toma de muestra de AGUA.
 * - Las sedes ≥ 1.000 m² son CRÍTICAS y exigen instrumental técnico completo (PAT, ILUMINACION, RUIDO, AGUA).
 */
function evaluarLogisticaSede(est) {
  if (!est) return null;
  const acts = obtenerActividadesDeSede(est) || [];

  // Verificación de documentos existentes con mapeo a la nomenclatura oficial
  const hasCv = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'constancia_visita');
  const hasRgrl = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'confeccion_rgrl');
  const hasRar = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'confeccion_rar');
  const hasFotografico = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'informe_tecnico');
  const hasAgua = acts.some(a => ['muestra_agua', 'analisis_agua'].includes(normalizarTipoActividad(a.tipoActividad)));
  const hasIluminacion = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_iluminacion');
  const hasRuido = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_ruido');
  const hasPat = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'medicion_pat');
  const hasErgonomia = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'res_886');
  const hasCargaFuego = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'carga_fuego');
  const hasCapacitacion = acts.some(a => normalizarTipoActividad(a.tipoActividad) === 'capacitaciones');

  // Cálculo de Superficie y Nivel de Criticidad
  const supRaw = String(est.superficie || '0').replace(/\./g, '').replace(',', '.');
  const supNum = parseFloat(supRaw) || 0;
  const esGranSup = Boolean(supNum >= 1000 || est.requiereMediciones);

  let nivelCriticidad = 'ESTANDAR';
  let criticidadLabel = 'Estándar (<300 m²)';
  let criticidadBadgeClass = 'badge-neutral';
  let requiereInstrumentalPesado = false;

  if (esGranSup) {
    nivelCriticidad = 'CRITICO';
    criticidadLabel = 'CRÍTICO (≥1.000 m²)';
    criticidadBadgeClass = 'badge-alert';
    requiereInstrumentalPesado = true;
  } else if (supNum >= 300) {
    nivelCriticidad = 'MEDIO';
    criticidadLabel = 'Medio (300-999 m²)';
    criticidadBadgeClass = 'badge-warn';
  }

  // Backlog de Acciones a Realizar en 1ª Visita (Usa la nomenclatura exacta del lineamiento)
  const pendientes = [];

  // 1. Constancia de Visita Oficial in situ
  if (!hasCv) {
    pendientes.push({
      cod: 'CV',
      label: 'Constancia de Visita',
      icon: 'fa-clipboard-check',
      color: '#0284c7',
      desc: 'Formulario oficial SRT firmado in situ en 1ª visita',
      critico: true
    });
  }

  // 2. Relevamiento General de Riesgos Laborales (Dec. 351/79)
  if (!hasRgrl) {
    pendientes.push({
      cod: 'RGRL',
      label: 'Relevamiento RGRL',
      icon: 'fa-list-check',
      color: '#1e40af',
      desc: 'RGRL de común acuerdo con referente del organismo',
      critico: true
    });
  }

  // 3. Relevamiento de Agentes de Riesgo
  if (!hasRar) {
    pendientes.push({
      cod: 'RAR',
      label: 'Relevamiento RAR',
      icon: 'fa-users',
      color: '#0369a1',
      desc: 'Confirmar, rectificar o ratificar nómina de expuestos',
      critico: true
    });
  }

  // 4. Informe Fotográfico de relevamiento
  if (!hasFotografico) {
    pendientes.push({
      cod: 'FOTOGRAFICO',
      label: 'Informe Fotográfico',
      icon: 'fa-camera',
      color: '#0f766e',
      desc: 'Registro fotográfico de desvíos y mejoras edilicias',
      critico: false
    });
  }

  // 5. Toma de Muestra de Agua (Obligatorio en 1ª Visita según lineamientos)
  if (!hasAgua) {
    pendientes.push({
      cod: 'AGUA',
      label: 'Muestra de Agua (Toma in situ)',
      icon: 'fa-droplet',
      color: '#0284c7',
      desc: 'Toma obligatoria de muestra in situ en 1ª visita para lab',
      instrumental: true
    });
  }

  // 6. Mediciones en sedes críticas y medianas
  if (esGranSup) {
    // PAT: Prioridad máxima en sedes ≥ 1.000 m²
    if (!hasPat) {
      pendientes.push({
        cod: 'PAT',
        label: 'Puesta a Tierra (Res. 900/15)',
        icon: 'fa-bolt',
        color: '#b45309',
        desc: 'Medición con Telurómetro e instrumental de campo',
        instrumental: true,
        critico: true
      });
    }
  }

  if (esGranSup || supNum >= 300) {
    if (!hasIluminacion) {
      pendientes.push({
        cod: 'ILUMINACION',
        label: 'Medición de Iluminación (Res. 84/12)',
        icon: 'fa-lightbulb',
        color: '#d97706',
        desc: 'Medición simplificada in situ con luxómetro',
        instrumental: true
      });
    }
    if (!hasRuido) {
      pendientes.push({
        cod: 'RUIDO',
        label: 'Medición de Ruido (Res. 85/12)',
        icon: 'fa-volume-high',
        color: '#b91c1c',
        desc: 'Medición in situ con decibelímetro/sonómetro',
        instrumental: true
      });
    }
  }

  // 7. Ergonomía (Res. SRT 886/15)
  if (!hasErgonomia) {
    pendientes.push({
      cod: 'ERGONOMIA',
      label: 'Protocolo Ergonomía (Res. 886/15)',
      icon: 'fa-person-walking',
      color: '#4338ca',
      desc: 'Relevamiento ergonómico inicial en puestos de trabajo'
    });
  }

  // 8. Carga de Fuego y Extintores
  if (!hasCargaFuego) {
    pendientes.push({
      cod: 'CARGA_FUEGO',
      label: 'Estudio de Carga de Fuego',
      icon: 'fa-fire-extinguisher',
      color: '#dc2626',
      desc: 'Relevamiento de carga de fuego y potencial extintor'
    });
  }

  // 9. Plan de Capacitación Anual
  if (!hasCapacitacion) {
    pendientes.push({
      cod: 'CAPACITACION',
      label: 'Plan de Capacitación Anual',
      icon: 'fa-chalkboard-user',
      color: '#059669',
      desc: 'Confeccionar plan y coordinar capacitaciones in situ/virtuales'
    });
  }

  // Mapeo de documentos registrados usando la nomenclatura oficial
  const realizadas = acts.map(a => {
    const norm = normalizarTipoActividad(a.tipoActividad);
    let codigoOficial = 'DOC';
    if (norm === 'constancia_visita') codigoOficial = 'CV';
    else if (norm === 'confeccion_rgrl') codigoOficial = 'RGRL';
    else if (norm === 'confeccion_rar') codigoOficial = 'RAR';
    else if (norm === 'informe_tecnico') codigoOficial = 'FOTOGRAFICO';
    else if (norm === 'muestra_agua' || norm === 'analisis_agua') codigoOficial = 'AGUA';
    else if (norm === 'medicion_iluminacion') codigoOficial = 'ILUMINACION';
    else if (norm === 'medicion_ruido') codigoOficial = 'RUIDO';
    else if (norm === 'medicion_pat') codigoOficial = 'PAT';
    else if (norm === 'res_886') codigoOficial = 'ERGONOMIA';
    else if (norm === 'carga_fuego') codigoOficial = 'CARGA_FUEGO';
    else if (norm === 'capacitaciones') codigoOficial = 'CAPACITACION';
    else {
      const cat = CATALOGO_ACTIVIDADES[norm] || CATALOGO_ACTIVIDADES[a.tipoActividad];
      codigoOficial = cat ? (cat.codigo || norm.toUpperCase()) : 'DOC';
    }

    return {
      codigo: codigoOficial,
      tipoNorm: norm,
      fecha: a.fechaActividad ? formatearFechaDdmmaaa(a.fechaActividad) : '',
      fileUrl: a.fileUrl || a.driveUrl || ''
    };
  });

  return {
    ...est,
    supNum,
    esGranSup,
    nivelCriticidad,
    criticidadLabel,
    criticidadBadgeClass,
    requiereInstrumentalPesado,
    hasCv,
    hasAgua,
    hasPat,
    pendientes,
    realizadas,
    totalPendientes: pendientes.length,
    totalRealizadas: realizadas.length,
    isAlDia: (pendientes.length === 0)
  };
}

/**
 * Inicializa y renderiza la vista completa de Logística & BI
 */
function renderVistaLogistica() {
  const allEsts = Object.values(AppState.establecimientos || {});
  if (allEsts.length === 0) return;

  // 1. Poblar selector de Localidades ORDENADO POR CONCENTRACIÓN DE SEDES
  const selLoc = document.getElementById('logistica-filtro-localidad');
  const selOrg = document.getElementById('logistica-filtro-organismo');

  if (selLoc && selLoc.options.length <= 1) {
    const concentradas = calcularConcentracionLocalidades();
    let locOptions = '<option value="">Todas las Localidades (' + concentradas.length + ' en Entre Ríos)</option>';
    concentradas.forEach((c, idx) => {
      const critStr = c.sedesCriticas > 0 ? ` · ${c.sedesCriticas} críticas` : '';
      locOptions += `<option value="${escapeHtml(c.localidad)}">${idx + 1}. ${escapeHtml(c.localidad)} (${c.totalSedes} sedes${critStr})</option>`;
    });
    selLoc.innerHTML = locOptions;
    if (AppState.logisticaFiltroLoc) selLoc.value = AppState.logisticaFiltroLoc;
  }

  if (selOrg && selOrg.options.length <= 1) {
    const orgs = new Set();
    allEsts.forEach(e => {
      if (e.organismo) orgs.add(e.organismo.trim());
    });
    const sortedOrgs = Array.from(orgs).sort((a, b) => a.localeCompare(b));
    let orgOptions = '<option value="">Todos los Organismos (' + sortedOrgs.length + ')</option>';
    sortedOrgs.forEach(o => {
      orgOptions += `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`;
    });
    selOrg.innerHTML = orgOptions;
    if (AppState.logisticaFiltroOrg) selOrg.value = AppState.logisticaFiltroOrg;
  }

  // 2. Renderizar ranking de concentración por localidad
  renderTablaConcentracionLocalidades();

  // 3. Poblar accesos directos de rutas principales (Top localidades con más sedes)
  renderPildorasLocalidadesLogistica();

  // 4. Filtrar y procesar datos de la matriz detallada
  filtrarVistaLogistica();

  // 5. Conmutar a modo inicial (por defecto concentración si no hay localidad seleccionada)
  const modoInicial = AppState.logisticaModo || (AppState.logisticaFiltroLoc ? 'detalle' : 'concentracion');
  conmutarModoLogistica(modoInicial);
}
window.renderVistaLogistica = renderVistaLogistica;

/**
 * Conmuta entre la sub-vista de Concentración por Localidad y la Matriz Detallada
 */
function conmutarModoLogistica(modo) {
  AppState.logisticaModo = modo;
  const btnConc = document.getElementById('tab-log-concentracion');
  const btnDet = document.getElementById('tab-log-detalle');
  const contConc = document.getElementById('contenedor-logistica-concentracion');
  const contDet = document.getElementById('contenedor-logistica-detalle');

  if (modo === 'concentracion') {
    if (btnConc) btnConc.classList.add('on');
    if (btnDet) btnDet.classList.remove('on');
    if (contConc) contConc.style.display = 'block';
    if (contDet) contDet.style.display = 'none';
    renderTablaConcentracionLocalidades();
  } else {
    if (btnConc) btnConc.classList.remove('on');
    if (btnDet) btnDet.classList.add('on');
    if (contConc) contConc.style.display = 'none';
    if (contDet) contDet.style.display = 'block';
    filtrarVistaLogistica();
  }
}
window.conmutarModoLogistica = conmutarModoLogistica;

/**
 * Calcula el agrupamiento y concentración geo-logística por localidad en Entre Ríos
 */
function calcularConcentracionLocalidades() {
  const allEsts = Object.values(AppState.establecimientos || {});
  const evaluadas = allEsts.map(evaluarLogisticaSede).filter(Boolean);

  const locMap = {};

  evaluadas.forEach(e => {
    const loc = (e.localidad || 'Entre Ríos').trim();
    if (!locMap[loc]) {
      locMap[loc] = {
        localidad: loc,
        provincia: 'Entre Ríos',
        totalSedes: 0,
        sedesCriticas: 0,
        sedesMedianas: 0,
        sedesEstandar: 0,
        organismos: new Set(),
        sedesConCv: 0,
        sedesSinCv: 0,
        totalAccionesPendientes: 0,
        totalDocsRealizados: 0,
        superficieAcumulada: 0,
        sedes: []
      };
    }

    const item = locMap[loc];
    item.totalSedes++;
    item.sedes.push(e);
    item.superficieAcumulada += (e.supNum || 0);

    if (e.organismo) item.organismos.add(e.organismo);

    if (e.nivelCriticidad === 'CRITICO') item.sedesCriticas++;
    else if (e.nivelCriticidad === 'MEDIO') item.sedesMedianas++;
    else item.sedesEstandar++;

    if (e.hasCv) item.sedesConCv++;
    else item.sedesSinCv++;

    item.totalAccionesPendientes += e.pendientes.length;
    item.totalDocsRealizados += e.realizadas.length;
  });

  const totalUniverso = allEsts.length || 1;

  const lista = Object.values(locMap).map(item => {
    const sharePct = ((item.totalSedes / totalUniverso) * 100).toFixed(1);
    const avance1raVisitaPct = item.totalSedes > 0 ? Math.round((item.sedesConCv / item.totalSedes) * 100) : 0;
    return {
      ...item,
      sharePct,
      avance1raVisitaPct,
      organismosLista: Array.from(item.organismos).sort()
    };
  });

  // Ordenar estrictamente de mayor a menor concentración
  lista.sort((a, b) => {
    if (b.totalSedes !== a.totalSedes) return b.totalSedes - a.totalSedes;
    return b.sedesCriticas - a.sedesCriticas;
  });

  return lista;
}
window.calcularConcentracionLocalidades = calcularConcentracionLocalidades;

/**
 * Renderiza la tabla ejecutiva de concentración territorial
 */
function renderTablaConcentracionLocalidades(filtroTexto = '') {
  const tbody = document.getElementById('tabla-concentracion-tbody');
  if (!tbody) return;

  const lista = calcularConcentracionLocalidades();
  const txt = (filtroTexto || document.getElementById('logistica-busqueda-localidad')?.value || '').trim().toLowerCase();

  const filtradas = lista.filter(item => {
    if (!txt) return true;
    return item.localidad.toLowerCase().includes(txt) || item.provincia.toLowerCase().includes(txt);
  });

  if (filtradas.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align:center;padding:32px;color:var(--text-muted);">
          No se encontraron localidades que coincidan con la búsqueda.
        </td>
      </tr>
    `;
    return;
  }

  const maxSedes = lista.length > 0 ? lista[0].totalSedes : 1;

  const html = filtradas.map((item, idx) => {
    const barWidth = Math.max(6, Math.round((item.totalSedes / maxSedes) * 100));

    // Badges de organismos presentes en la ciudad
    const orgPills = item.organismosLista.slice(0, 3).map(org => {
      const abrev = obtenerAbreviaturaOrganismo(org);
      return `<span style="display:inline-block;background:#E3EDEF;color:var(--primary);font-size:9.5px;font-weight:700;padding:1px 5px;border-radius:2px;margin:1px;border:1px solid #B8D5DB;" title="${escapeHtml(org)}">${escapeHtml(abrev)}</span>`;
    }).join(' ');

    const orgsExtra = item.organismosLista.length > 3 ? `<span style="font-size:10px;color:var(--text-muted);font-weight:600;">+${item.organismosLista.length - 3}</span>` : '';

    const critBadge = item.sedesCriticas > 0 
      ? `<span class="badge badge-alert" style="font-weight:700;font-size:11px;" title="${item.sedesCriticas} sedes ≥ 1.000 m²"><i class="fa-solid fa-triangle-exclamation"></i> ${item.sedesCriticas} crítica${item.sedesCriticas > 1 ? 's' : ''}</span>`
      : `<span style="color:#94a3b8;font-size:11px;">0</span>`;

    const supAcumFmt = item.superficieAcumulada > 0 ? `${Math.round(item.superficieAcumulada).toLocaleString('es-AR')} m²` : '-';

    return `
      <tr>
        <td style="text-align:center;font-size:11.5px;font-weight:700;color:var(--text-muted);">${idx + 1}</td>
        <td>
          <div style="font-weight:700;font-size:13.5px;color:var(--text-main);">
            <i class="fa-solid fa-location-dot" style="color:var(--primary);margin-right:5px;"></i>${escapeHtml(item.localidad)}
          </div>
          <div style="font-size:10.5px;color:var(--text-muted);">Entre Ríos · Sup. total: ${supAcumFmt}</div>
        </td>
        <td style="text-align:center;">
          <div style="font-weight:800;font-size:14px;color:var(--primary);font-family:var(--font-mono);">
            ${item.totalSedes} <span style="font-size:11px;font-weight:600;color:var(--text-muted);">sedes (${item.sharePct}%)</span>
          </div>
          <div style="width:100%;height:5px;background:#E2E8F0;border-radius:3px;margin-top:4px;overflow:hidden;">
            <div style="width:${barWidth}%;height:100%;background:var(--primary);border-radius:3px;"></div>
          </div>
        </td>
        <td style="text-align:center;">
          ${critBadge}
        </td>
        <td>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:2px;">
            ${orgPills} ${orgsExtra}
          </div>
        </td>
        <td style="text-align:center;">
          <div style="font-weight:700;font-size:12px;color:${item.avance1raVisitaPct === 100 ? '#15803d' : '#991b1b'};">
            ${item.sedesConCv} / ${item.totalSedes} (${item.avance1raVisitaPct}%)
          </div>
          <div style="font-size:10px;color:var(--text-muted);">
            ${item.sedesSinCv > 0 ? `<span style="color:#b91c1c;font-weight:600;">${item.sedesSinCv} sin 1ª visita</span>` : '<span style="color:#15803d;">Todas visitadas</span>'}
          </div>
        </td>
        <td>
          <div style="font-weight:700;font-size:12px;color:#b45309;">
            <i class="fa-solid fa-list-check" style="margin-right:4px;"></i>${item.totalAccionesPendientes} tareas pendientes
          </div>
          <div style="font-size:10.5px;color:var(--text-muted);">
            ${item.totalDocsRealizados} docs ya registrados
          </div>
        </td>
        <td style="text-align:center;">
          <div style="display:flex;align-items:center;justify-content:center;gap:4px;">
            <button type="button" class="chip" onclick="enfocarLocalidadDesdeConcentracion('${escapeHtml(item.localidad)}')" style="font-weight:700;font-size:11.5px;color:#fff;background:var(--primary);border-color:var(--primary);padding:4px 10px;" title="Ver las ${item.totalSedes} sedes de ${escapeHtml(item.localidad)} en la hoja de ruta detallada">
              <i class="fa-solid fa-route"></i> Ver Ruta
            </button>
            <button type="button" class="chip" onclick="exportarHojaRutaLocalidadEspecifica('${escapeHtml(item.localidad)}')" style="padding:4px 7px;font-size:11px;color:#15803d;" title="Descargar CSV de ${escapeHtml(item.localidad)}">
              <i class="fa-solid fa-file-excel"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  tbody.innerHTML = html;
}
window.renderTablaConcentracionLocalidades = renderTablaConcentracionLocalidades;

function filtrarTablaConcentracionLocalidades() {
  const val = document.getElementById('logistica-busqueda-localidad')?.value || '';
  renderTablaConcentracionLocalidades(val);
}
window.filtrarTablaConcentracionLocalidades = filtrarTablaConcentracionLocalidades;

/**
 * Enfoca directamente una localidad desde el ranking de concentración
 */
function enfocarLocalidadDesdeConcentracion(loc) {
  const selLoc = document.getElementById('logistica-filtro-localidad');
  if (selLoc) selLoc.value = loc;
  AppState.logisticaFiltroLoc = loc;

  // Actualizar banner superior
  const banner = document.getElementById('log-banner-localidad-activa');
  const bannerTxt = document.getElementById('log-banner-texto');
  if (banner && bannerTxt) {
    bannerTxt.textContent = `📍 Localidad enfocada: ${loc}`;
    banner.style.display = 'inline-flex';
  }

  conmutarModoLogistica('detalle');
}
window.enfocarLocalidadDesdeConcentracion = enfocarLocalidadDesdeConcentracion;

/**
 * Exporta el CSV de una localidad específica
 */
function exportarHojaRutaLocalidadEspecifica(loc) {
  const allEsts = Object.values(AppState.establecimientos || {});
  const sedesLoc = allEsts.map(evaluarLogisticaSede).filter(e => e && e.localidad === loc);
  if (sedesLoc.length === 0) {
    mostrarToast(`No hay sedes en ${loc}`);
    return;
  }
  window._logisticaEstablecimientosFiltrados = sedesLoc;
  exportarHojaRutaLogisticaCSV();
}
window.exportarHojaRutaLocalidadEspecifica = exportarHojaRutaLocalidadEspecifica;

/**
 * Renderiza botones chip para acceso rápido a las localidades con más sedes
 */
function renderPildorasLocalidadesLogistica() {
  const container = document.getElementById('logistica-pildoras-localidades');
  if (!container) return;

  const allEsts = Object.values(AppState.establecimientos || {});
  const locCounts = {};
  allEsts.forEach(e => {
    const loc = (e.localidad || 'Entre Ríos').trim();
    locCounts[loc] = (locCounts[loc] || 0) + 1;
  });

  const topLocs = Object.entries(locCounts).sort((a, b) => b[1] - a[1]).slice(0, 9);
  const currentLoc = document.getElementById('logistica-filtro-localidad')?.value || AppState.logisticaFiltroLoc || '';

  let html = `
    <button type="button" class="chip ${!currentLoc ? 'on' : ''}" onclick="seleccionarLocalidadLogistica('')" style="font-size:11px;padding:3px 8px;min-height:26px;">
      Todas (${allEsts.length})
    </button>
  `;

  topLocs.forEach(([loc, count]) => {
    const isSelected = (currentLoc === loc);
    html += `
      <button type="button" class="chip ${isSelected ? 'on' : ''}" onclick="seleccionarLocalidadLogistica('${escapeHtml(loc)}')" style="font-size:11px;padding:3px 8px;min-height:26px;">
        ${escapeHtml(loc)} <span style="font-size:10px;opacity:0.8;margin-left:2px;">(${count})</span>
      </button>
    `;
  });

  container.innerHTML = html;
}
window.renderPildorasLocalidadesLogistica = renderPildorasLocalidadesLogistica;

/**
 * Selecciona una localidad desde un chip de acceso directo
 */
function seleccionarLocalidadLogistica(loc) {
  const selLoc = document.getElementById('logistica-filtro-localidad');
  if (selLoc) selLoc.value = loc;
  AppState.logisticaFiltroLoc = loc;

  const banner = document.getElementById('log-banner-localidad-activa');
  const bannerTxt = document.getElementById('log-banner-texto');
  if (banner && bannerTxt) {
    if (loc) {
      bannerTxt.textContent = `📍 Localidad enfocada: ${loc}`;
      banner.style.display = 'inline-flex';
    } else {
      banner.style.display = 'none';
    }
  }

  renderPildorasLocalidadesLogistica();
  filtrarVistaLogistica();
}
window.seleccionarLocalidadLogistica = seleccionarLocalidadLogistica;

/**
 * Filtra los datos territoriales, prioriza por criticidad/superficie y actualiza KPIs
 */
function filtrarVistaLogistica() {
  const selLoc = document.getElementById('logistica-filtro-localidad');
  const selOrg = document.getElementById('logistica-filtro-organismo');
  const selCrit = document.getElementById('logistica-filtro-criticidad');
  const selEstado = document.getElementById('logistica-filtro-estado');
  const selOrden = document.getElementById('logistica-orden-criterio');
  const inputBusqueda = document.getElementById('logistica-busqueda-texto');

  const locVal = selLoc ? selLoc.value.trim() : '';
  const orgVal = selOrg ? selOrg.value.trim() : '';
  const critVal = selCrit ? selCrit.value : 'todos';
  const estadoVal = selEstado ? selEstado.value : 'pendientes';
  const ordenVal = selOrden ? selOrden.value : 'superficie_desc';
  const txtVal = inputBusqueda ? inputBusqueda.value.trim().toLowerCase() : '';

  AppState.logisticaFiltroLoc = locVal;
  AppState.logisticaFiltroOrg = orgVal;
  AppState.logisticaFiltroCrit = critVal;
  AppState.logisticaFiltroEstado = estadoVal;
  AppState.logisticaOrden = ordenVal;
  AppState.logisticaBusqueda = txtVal;

  const allEsts = Object.values(AppState.establecimientos || {});
  const evaluadas = allEsts.map(evaluarLogisticaSede).filter(Boolean);

  const filtradas = evaluadas.filter(e => {
    if (locVal && e.localidad !== locVal) return false;
    if (orgVal && e.organismo !== orgVal && !sonOrganismosCoincidentes(e.organismo, orgVal)) return false;

    // Filtro por Criticidad de Superficie
    if (critVal === 'critico' && e.nivelCriticidad !== 'CRITICO') return false;
    if (critVal === 'medio' && e.nivelCriticidad !== 'MEDIO') return false;
    if (critVal === 'estandar' && e.nivelCriticidad !== 'ESTANDAR') return false;

    // Filtro por Estado de 1ª Visita
    if (estadoVal === 'pendientes' && e.pendientes.length === 0) return false;
    if (estadoVal === 'sin_cv' && e.hasCv) return false;
    if (estadoVal === 'al_dia' && e.pendientes.length > 0) return false;

    if (txtVal) {
      const match = (e.organismo && e.organismo.toLowerCase().includes(txtVal)) ||
                    (e.nombreEstablecimiento && e.nombreEstablecimiento.toLowerCase().includes(txtVal)) ||
                    (e.domicilio && e.domicilio.toLowerCase().includes(txtVal)) ||
                    (e.localidad && e.localidad.toLowerCase().includes(txtVal)) ||
                    (e.nroEstab && String(e.nroEstab).toLowerCase().includes(txtVal));
      if (!match) return false;
    }
    return true;
  });

  // Ordenamiento Logístico (Por defecto: Mayor a menor superficie para tomar los más grandes como críticos)
  filtradas.sort((a, b) => {
    if (ordenVal === 'superficie_desc') {
      if (b.supNum !== a.supNum) return b.supNum - a.supNum;
      return b.pendientes.length - a.pendientes.length;
    } else if (ordenVal === 'pendientes_desc') {
      if (b.pendientes.length !== a.pendientes.length) return b.pendientes.length - a.pendientes.length;
      return b.supNum - a.supNum;
    } else if (ordenVal === 'localidad_asc') {
      const lComp = (a.localidad || '').localeCompare(b.localidad || '');
      if (lComp !== 0) return lComp;
      return b.supNum - a.supNum;
    } else if (ordenVal === 'organismo_asc') {
      const oComp = (a.organismo || '').localeCompare(b.organismo || '');
      if (oComp !== 0) return oComp;
      return b.supNum - a.supNum;
    }
    return b.supNum - a.supNum;
  });

  window._logisticaEstablecimientosFiltrados = filtradas;

  // Actualizar KPIs ejecutivos
  const locsPresentes = new Set(filtradas.map(e => e.localidad || 'Entre Ríos'));
  const sedesConPend = filtradas.filter(e => e.pendientes.length > 0).length;
  const sedesCriticas = filtradas.filter(e => e.nivelCriticidad === 'CRITICO').length;
  const totalTareas = filtradas.reduce((sum, e) => sum + e.pendientes.length, 0);

  const kpiLoc = document.getElementById('log-kpi-localidades');
  if (kpiLoc) kpiLoc.textContent = locsPresentes.size;

  const kpiSedes = document.getElementById('log-kpi-sedes');
  if (kpiSedes) kpiSedes.textContent = filtradas.length;

  const kpiSedesSub = document.getElementById('log-kpi-sedes-sub');
  if (kpiSedesSub) {
    kpiSedesSub.textContent = locVal ? `En ${locVal}` : `De ${allEsts.length} sedes del universo`;
  }

  const kpiPend = document.getElementById('log-kpi-pendientes');
  if (kpiPend) kpiPend.textContent = sedesConPend;

  const kpiPendPct = document.getElementById('log-kpi-pendientes-pct');
  if (kpiPendPct) {
    const pct = filtradas.length > 0 ? Math.round((sedesConPend / filtradas.length) * 100) : 0;
    kpiPendPct.textContent = `${pct}% con tareas pendientes`;
  }

  const kpiInst = document.getElementById('log-kpi-instrumental');
  if (kpiInst) kpiInst.textContent = sedesCriticas;

  const kpiTareas = document.getElementById('log-kpi-total-tareas');
  if (kpiTareas) kpiTareas.textContent = totalTareas;

  const contadorEl = document.getElementById('logistica-tabla-contador');
  if (contadorEl) {
    contadorEl.textContent = `Mostrando ${filtradas.length} sedes (${sedesCriticas} críticas ≥1.000 m² · ${totalTareas} tareas pendientes en terreno)`;
  }

  // Renderizar tabla
  renderTablaLogistica(filtradas);
  renderPildorasLocalidadesLogistica();
}
window.filtrarVistaLogistica = filtrarVistaLogistica;

/**
 * Renderiza el cuerpo de la tabla logística con la nomenclatura oficial de los documentos
 */
function renderTablaLogistica(list) {
  const tbody = document.getElementById('tabla-logistica-tbody');
  if (!tbody) return;

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center;padding:36px;color:var(--text-muted);font-size:13px;">
          <i class="fa-solid fa-route" style="font-size:24px;color:#94a3b8;margin-bottom:8px;display:block;"></i>
          No se encontraron sedes para planificar con los filtros seleccionados.
        </td>
      </tr>
    `;
    return;
  }

  const html = list.map((est, idx) => {
    const nroEstabDisplay = est.nroEstab ? `N° ${est.nroEstab}` : 'S/N';
    const supDisplay = est.supNum > 0 ? `${est.supNum.toLocaleString('es-AR')} m²` : '<span style="color:#94a3b8;">S/D</span>';

    // Badge de Criticidad por Superficie
    let badgeCriticidadHtml = '';
    if (est.nivelCriticidad === 'CRITICO') {
      badgeCriticidadHtml = `
        <span class="badge badge-alert" style="font-size:9.5px;font-weight:700;" title="Sede Crítica (≥1.000 m²): requiere instrumental técnico completo en 1ª visita">
          <i class="fa-solid fa-triangle-exclamation"></i> CRÍTICO
        </span>
      `;
    } else if (est.nivelCriticidad === 'MEDIO') {
      badgeCriticidadHtml = `
        <span class="badge badge-warn" style="font-size:9px;" title="Sede Mediana (300 a 999 m²)">
          <i class="fa-solid fa-circle-dot"></i> MEDIO
        </span>
      `;
    } else {
      badgeCriticidadHtml = `
        <span class="badge badge-neutral" style="font-size:9px;" title="Sede Estándar (<300 m²)">
          ESTÁNDAR
        </span>
      `;
    }

    // Badges de acciones a realizar en 1ª Visita usando la NOMENCLATURA EXACTA DE ARCHIVOS
    let pendientesHtml = '';
    if (est.pendientes.length === 0) {
      pendientesHtml = `<span class="badge badge-ok"><i class="fa-solid fa-circle-check"></i> 1ª Visita Completa</span>`;
    } else {
      const pills = est.pendientes.map(p => {
        let bClass = 'badge-alert';
        if (p.cod === 'AGUA') bClass = 'badge-info';
        else if (p.instrumental) bClass = 'badge-warn';
        else if (p.cod === 'ERGONOMIA' || p.cod === 'CARGA_FUEGO' || p.cod === 'CAPACITACION') bClass = 'badge-neutral';

        return `
          <span class="badge ${bClass}" style="font-size:10px;padding:2px 6px;font-weight:700;" title="${escapeHtml(p.desc)}">
            <i class="fa-solid ${p.icon}"></i> ${p.cod}
          </span>
        `;
      }).join(' ');

      // Alerta de equipamiento a cargar en el móvil según criticidad de la sede
      let avisoCarga = '';
      if (est.nivelCriticidad === 'CRITICO') {
        avisoCarga = `
          <div style="font-size:9.5px;color:#991B1B;background:#FEE2E2;border:1px solid #FCA5A5;padding:2px 6px;border-radius:2px;margin-top:3px;font-weight:600;">
            <i class="fa-solid fa-toolbox"></i> Cargar: Telurómetro (PAT) + Luxómetro (ILUM) + Sonómetro (RUIDO) + Frascos (AGUA)
          </div>
        `;
      } else {
        avisoCarga = `
          <div style="font-size:9.5px;color:#0369A1;margin-top:2px;">
            <i class="fa-solid fa-droplet"></i> Toma in situ de AGUA + Formularios
          </div>
        `;
      }

      pendientesHtml = `<div style="display:flex;flex-wrap:wrap;gap:3px;">${pills}</div>${avisoCarga}`;
    }

    // Badges de acciones ya realizadas usando la NOMENCLATURA OFICIAL
    let realizadasHtml = '';
    if (est.realizadas.length === 0) {
      realizadasHtml = `
        <span style="font-size:10.5px;color:#991B1B;background:#FEE2E2;border:1px solid #FCA5A5;padding:2px 6px;border-radius:2px;font-weight:600;">
          <i class="fa-solid fa-clock"></i> Sin 1ª Visita
        </span>
      `;
    } else {
      const pillsRealizadas = est.realizadas.slice(0, 5).map(r => `
        <span class="badge badge-ok" style="font-size:9.5px;padding:1px 5px;font-weight:700;" title="Documento registrado: ${r.codigo} ${r.fecha ? `(${r.fecha})` : ''}">
          <i class="fa-solid fa-check"></i> ${r.codigo}${r.fecha ? ` <span style="font-weight:normal;opacity:0.85;">${r.fecha}</span>` : ''}
        </span>
      `).join(' ');
      const mas = est.realizadas.length > 5 ? `<span style="font-size:10px;color:var(--text-muted);font-weight:600;">+${est.realizadas.length - 5}</span>` : '';
      realizadasHtml = `<div style="display:flex;flex-wrap:wrap;gap:2px;align-items:center;">${pillsRealizadas} ${mas}</div>`;
    }

    const mapQuery = encodeURIComponent(`${est.domicilio}, ${est.localidad}, Entre Rios`);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${mapQuery}`;

    const orgNombre = est.organismo || 'Sin Organismo';
    const orgAbrev = obtenerAbreviaturaOrganismo(orgNombre);

    return `
      <tr>
        <td style="text-align:center;font-size:11px;color:var(--text-muted);">${idx + 1}</td>
        <td>
          <div style="font-weight:700;color:var(--text-main);">${escapeHtml(est.localidad)}</div>
        </td>
        <td>
          <span style="font-size:11px;font-weight:700;background:#E3EDEF;color:var(--primary);padding:2px 6px;border-radius:2px;border:1px solid #B8D5DB;display:inline-block;max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(orgNombre)}">
            ${escapeHtml(orgAbrev)}
          </span>
          <div style="font-size:10px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px;">${escapeHtml(orgNombre)}</div>
        </td>
        <td>
          <div style="font-weight:700;color:var(--text-main);cursor:pointer;" onclick="seleccionarEstablecimiento('${est.id}'); cambiarVistaPrincipal('sedes');" title="Abrir legajo de esta sede">
            ${escapeHtml(est.nombreEstablecimiento)}
          </div>
          <div style="font-size:10.5px;color:var(--text-muted);font-family:var(--font-mono);">
            ${nroEstabDisplay} · CUIT: ${est.cuit}
          </div>
        </td>
        <td>
          <div style="font-size:12px;color:var(--text-main);"><i class="fa-solid fa-location-dot" style="color:#A8470A;margin-right:4px;"></i>${escapeHtml(est.domicilio)}</div>
          <a href="${mapsUrl}" target="_blank" style="font-size:10.5px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:3px;margin-top:2px;" title="Ver ubicación en Google Maps">
            <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:9.5px;"></i> Ver en Google Maps
          </a>
        </td>
        <td style="text-align:center;">
          <div style="font-weight:700;font-family:var(--font-mono);font-size:12px;">${supDisplay}</div>
          <div style="margin-top:2px;">${badgeCriticidadHtml}</div>
        </td>
        <td>${pendientesHtml}</td>
        <td>${realizadasHtml}</td>
        <td style="text-align:center;">
          <button type="button" class="chip" onclick="seleccionarEstablecimiento('${est.id}'); cambiarVistaPrincipal('sedes');" style="padding:4px 8px;font-size:11px;font-weight:600;color:var(--primary);width:100%;justify-content:center;" title="Abrir legajo y cargar documentos">
            <i class="fa-solid fa-folder-open"></i> Ficha
          </button>
        </td>
      </tr>
    `;
  }).join('');

  tbody.innerHTML = html;
}

/**
 * Exporta la lista filtrada a una planilla CSV compatible con Excel, priorizando por criticidad y superficie
 */
function exportarHojaRutaLogisticaCSV() {
  const list = window._logisticaEstablecimientosFiltrados || [];
  if (list.length === 0) {
    mostrarToast('No hay sedes para exportar con los filtros seleccionados.');
    return;
  }

  let csv = "data:text/csv;charset=utf-8,\uFEFF";
  csv += "LOCALIDAD;ORGANISMO;NRO_ESTABLECIMIENTO;NOMBRE_ESTABLECIMIENTO;DOMICILIO;SUPERFICIE_M2;CRITICIDAD_SUPERFICIE;ESTADO_1RA_VISITA;ACCIONES_PENDIENTES_1RA_VISITA;DOCUMENTOS_REGISTRADOS;INSTRUMENTAL_A_CARGAR_EN_MOVIL\n";

  list.forEach(e => {
    const pendStr = e.pendientes.map(p => p.cod).join(' + ') || 'COMPLETA';
    const realStr = e.realizadas.map(r => `${r.codigo}${r.fecha ? ` (${r.fecha})` : ''}`).join(' | ') || 'SIN DOCUMENTOS';
    const instStr = (e.nivelCriticidad === 'CRITICO') 
      ? 'TELUROMETRO (PAT) + LUXOMETRO (ILUMINACION) + SONOMETRO (RUIDO) + CONSERVADORA (AGUA)' 
      : 'FRASCOS TOMA DE AGUA + FORMULARIOS SRT';
    const estadoStr = e.pendientes.length === 0 ? '1RA VISITA COMPLETA' : (!e.hasCv ? 'SIN 1RA VISITA (URGENTE)' : `EN CURSO (${e.pendientes.length} PENDIENTES)`);

    csv += `"${(e.localidad || '').replace(/"/g, '""')}";`;
    csv += `"${(e.organismo || '').replace(/"/g, '""')}";`;
    csv += `"${(e.nroEstab || '').toString().replace(/"/g, '""')}";`;
    csv += `"${(e.nombreEstablecimiento || '').replace(/"/g, '""')}";`;
    csv += `"${(e.domicilio || '').replace(/"/g, '""')}";`;
    csv += `"${(e.supNum || 0).toString().replace(/"/g, '""')}";`;
    csv += `"${e.criticidadLabel}";`;
    csv += `"${estadoStr}";`;
    csv += `"${pendStr}";`;
    csv += `"${realStr}";`;
    csv += `"${instStr}"\n`;
  });

  const encodedUri = encodeURI(csv);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  const fecha = new Date().toISOString().substring(0, 10);
  link.setAttribute("download", `Hoja_de_Ruta_Logistica_HyS_${fecha}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  mostrarToast(`✓ Se descargó la Hoja de Ruta Logística (${list.length} sedes ordenadas por criticidad).`);
}
window.exportarHojaRutaLogisticaCSV = exportarHojaRutaLogisticaCSV;

/**
 * Abre una ventana imprimible optimizada para llevar en comisiones de campo, priorizando sedes críticas
 */
function imprimirHojaRutaLogistica() {
  const list = window._logisticaEstablecimientosFiltrados || [];
  if (list.length === 0) {
    mostrarToast('No hay sedes para imprimir con los filtros seleccionados.');
    return;
  }

  const locVal = document.getElementById('logistica-filtro-localidad')?.value || 'Todas las Localidades';
  const orgVal = document.getElementById('logistica-filtro-organismo')?.value || 'Todos los Organismos';

  const filas = list.map((e, idx) => {
    const pendStr = e.pendientes.map(p => `<span style="display:inline-block;border:1px solid #b91c1c;background:#fee2e2;color:#991b1b;padding:1px 5px;font-size:9.5px;font-weight:bold;margin:1px;border-radius:2px;">${p.cod}</span>`).join(' ') || '<span style="color:#15803d;font-weight:bold;">1ª VISITA COMPLETA</span>';
    const supStr = e.supNum > 0 ? `${e.supNum.toLocaleString('es-AR')} m²` : '-';
    
    let critBadge = `<span style="font-size:9px;color:#475569;">Estándar</span>`;
    if (e.nivelCriticidad === 'CRITICO') {
      critBadge = `<span style="background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;font-weight:bold;font-size:9px;padding:1px 4px;border-radius:2px;">CRÍTICO</span>`;
    } else if (e.nivelCriticidad === 'MEDIO') {
      critBadge = `<span style="background:#fef3c7;color:#92400e;border:1px solid #fcd34d;font-weight:bold;font-size:9px;padding:1px 4px;border-radius:2px;">MEDIO</span>`;
    }

    const equipStr = (e.nivelCriticidad === 'CRITICO') 
      ? '<div style="color:#b45309;font-weight:bold;font-size:9px;margin-top:2px;">⚡ INSTRUMENTAL: Telurómetro (PAT) + Luxómetro + Sonómetro + Muestra AGUA</div>' 
      : '<div style="color:#0369a1;font-size:9px;margin-top:2px;">💧 Toma de muestra AGUA + Planillas</div>';

    return `
      <tr style="border-bottom:1px solid #cbd5e1;">
        <td style="padding:6px 8px;text-align:center;font-size:11px;">[ &nbsp; ] ${idx + 1}</td>
        <td style="padding:6px 8px;font-weight:bold;font-size:11.5px;">${escapeHtml(e.localidad)}</td>
        <td style="padding:6px 8px;font-size:11px;">${escapeHtml(e.organismo)}</td>
        <td style="padding:6px 8px;font-size:11.5px;">
          <strong>${escapeHtml(e.nombreEstablecimiento)}</strong>
          <div style="font-size:10px;color:#64748b;">N° ${e.nroEstab || 'S/N'}</div>
        </td>
        <td style="padding:6px 8px;font-size:11px;">${escapeHtml(e.domicilio)}</td>
        <td style="padding:6px 8px;text-align:center;font-size:10.5px;">
          <div>${supStr}</div>
          <div style="margin-top:1px;">${critBadge}</div>
        </td>
        <td style="padding:6px 8px;">
          ${pendStr}
          ${equipStr}
        </td>
        <td style="padding:6px 8px;border-left:1px dashed #cbd5e1;width:110px;">
          <div style="height:35px;border-bottom:1px solid #94a3b8;"></div>
          <div style="font-size:8px;color:#94a3b8;text-align:center;margin-top:2px;">Firma / Fecha</div>
        </td>
      </tr>
    `;
  }).join('');

  const win = window.open('', '_blank');
  win.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Hoja de Ruta Logística HyS (1ª Visita) - IAPSER Seguros</title>
      <style>
        @page { size: A4 landscape; margin: 10mm; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; padding: 10px; font-size: 11px; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; }
        th { background: #0F4C5C; color: #fff; text-align: left; padding: 7px 8px; font-size: 11px; text-transform: uppercase; }
        .header-box { border-bottom: 2px solid #0F4C5C; padding-bottom: 8px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end; }
        @media print {
          .no-print { display: none; }
        }
      </style>
    </head>
    <body>
      <div class="no-print" style="margin-bottom:12px;display:flex;justify-content:space-between;background:#f8fafc;padding:10px 14px;border:1px solid #cbd5e1;border-radius:4px;">
        <div><strong>Vista previa de impresión:</strong> Hoja de Ruta Operativa de 1ª Visita (${list.length} sedes ordenadas por criticidad de superficie).</div>
        <button onclick="window.print()" style="background:#0F4C5C;color:#fff;border:none;padding:6px 16px;border-radius:3px;font-weight:bold;cursor:pointer;">Imprimir / Guardar como PDF</button>
      </div>

      <div class="header-box">
        <div>
          <h2 style="margin:0;color:#0F4C5C;font-size:17px;">IAPSER SEGUROS · GOBIERNO DE ENTRE RÍOS</h2>
          <div style="font-size:12px;font-weight:bold;margin-top:2px;">HOJA DE RUTA OPERATIVA · RELEVAMIENTO DE 1ª VISITA IN SITU</div>
          <div style="font-size:10.5px;color:#475569;margin-top:2px;">Filtro territorial: <strong>${escapeHtml(locVal)}</strong> | Organismo: <strong>${escapeHtml(orgVal)}</strong> | Prioridad: <strong>Superficie & Sedes Críticas Primero</strong></div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:10.5px;"><strong>Fecha:</strong> ${new Date().toLocaleDateString('es-AR')}</div>
          <div style="font-size:10.5px;"><strong>Sedes a Relevar:</strong> ${list.length}</div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="width:35px;text-align:center;">Check</th>
            <th style="width:110px;">Localidad</th>
            <th style="width:130px;">Organismo</th>
            <th style="width:180px;">Establecimiento / N°</th>
            <th style="width:200px;">Domicilio</th>
            <th style="width:85px;text-align:center;">Sup. / Criticidad</th>
            <th>Acciones 1ª Visita (Nomenclatura Docs)</th>
            <th style="width:110px;text-align:center;">Conformidad</th>
          </tr>
        </thead>
        <tbody>
          ${filas}
        </tbody>
      </table>
    </body>
    </html>
  `);
  win.document.close();
}
window.imprimirHojaRutaLogistica = imprimirHojaRutaLogistica;

// ============================================================================
// MÓDULO: INFORME "DETALLE SOBRE ADICIONALES HyS" DESDE EXCEL (.XLS / .XLSX)
// ============================================================================
const STORAGE_KEY_FIRMA_ADICIONALES = 'hys_firma_adicionales_custom_v1';
let _adicionalesRawRows = [];
let _adicionalesFileName = '';
let _adicionalesOmitidasSinCuit = 0;

function normalizarCuitExcel(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    // Evitar notación científica o decimales .0 en CUITs numéricos de Excel
    return Math.round(val).toString();
  }
  const str = String(val).trim();
  // Si viene como "20045455735.0", quitar ".0"
  if (/^\d+\.0+$/.test(str)) {
    return str.replace(/\.0+$/, '');
  }
  return str;
}

function esFilaEncabezadoAdicionales(row) {
  if (!row) return false;
  const colA = String(row.cuit || '').toLowerCase().trim();
  const colB = String(row.rs || '').toLowerCase().trim();
  const pareceHeaderA = colA.includes('cuit') || colA.includes('cuil') || colA.includes('doc') || (!/\d/.test(colA) && colA.length > 0);
  const pareceHeaderB = colB.includes('razon') || colB.includes('razón') || colB === 'rs' || colB === 'r.s.' || colB.includes('empresa') || colB.includes('empleador') || colB.includes('nombre');
  return pareceHeaderA || pareceHeaderB;
}

function abrirModalInformeAdicionales() {
  const modal = document.getElementById('modal-informe-adicionales');
  if (!modal) return;

  // Preseleccionar mes y año según filtro actual o fecha vigente
  const mesesNombres = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];
  const selMes = document.getElementById('adic-mes');
  const inpAnio = document.getElementById('adic-anio');

  if (selMes) {
    let idxMes = new Date().getMonth();
    if (typeof AppState !== 'undefined' && AppState.filtroMes && AppState.filtroMes !== 'todos') {
      const parsed = parseInt(AppState.filtroMes, 10);
      if (!isNaN(parsed) && parsed >= 1 && parsed <= 12) idxMes = parsed - 1;
    }
    selMes.value = mesesNombres[idxMes] || 'Octubre';
  }

  if (inpAnio) {
    let anioDef = new Date().getFullYear();
    if (typeof AppState !== 'undefined' && AppState.filtroAnioGlobal && AppState.filtroAnioGlobal !== 'todos') {
      const parsedAnio = parseInt(AppState.filtroAnioGlobal, 10);
      if (!isNaN(parsedAnio)) anioDef = parsedAnio;
    }
    inpAnio.value = anioDef;
  }

  actualizarUIFirmaAdicionales();
  onCambioFirmanteAdicionales();

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}
window.abrirModalInformeAdicionales = abrirModalInformeAdicionales;

function onCambioFirmanteAdicionales() {
  const sel = document.getElementById('adic-firmante-select');
  const customWrap = document.getElementById('adic-firmante-custom-wrap');
  const imgWrap = document.getElementById('adic-firma-img-wrap');
  if (!sel) return;
  const val = sel.value;
  if (customWrap) customWrap.style.display = val === 'otro' ? 'block' : 'none';
  if (imgWrap) imgWrap.style.display = (val === 'guido' || val === 'julieta') ? 'none' : 'block';
}
window.onCambioFirmanteAdicionales = onCambioFirmanteAdicionales;

function actualizarUIFirmaAdicionales() {
  const statusEl = document.getElementById('adic-firma-status');
  const delBtn = document.getElementById('adic-firma-borrar-btn');
  const saved = localStorage.getItem(STORAGE_KEY_FIRMA_ADICIONALES);
  if (saved) {
    if (statusEl) {
      statusEl.textContent = 'Firma guardada ✓';
      statusEl.style.color = '#15803D';
      statusEl.style.fontWeight = '600';
    }
    if (delBtn) delBtn.style.display = 'inline-block';
  } else {
    if (statusEl) {
      statusEl.textContent = 'Sin imagen';
      statusEl.style.color = '#64748B';
      statusEl.style.fontWeight = '400';
    }
    if (delBtn) delBtn.style.display = 'none';
  }
}

function cargarFirmaPersonalizadaAdicionales(input) {
  const file = input && input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      localStorage.setItem(STORAGE_KEY_FIRMA_ADICIONALES, e.target.result);
      actualizarUIFirmaAdicionales();
      mostrarToast('Imagen de firma guardada para futuros informes.');
    } catch (err) {
      mostrarToast('La imagen de firma es demasiado grande para guardarla localmente.');
    }
  };
  reader.readAsDataURL(file);
  input.value = '';
}
window.cargarFirmaPersonalizadaAdicionales = cargarFirmaPersonalizadaAdicionales;

function borrarFirmaPersonalizadaAdicionales() {
  localStorage.removeItem(STORAGE_KEY_FIRMA_ADICIONALES);
  actualizarUIFirmaAdicionales();
  mostrarToast('Imagen de firma eliminada.');
}
window.borrarFirmaPersonalizadaAdicionales = borrarFirmaPersonalizadaAdicionales;

function manejarDropExcelAdicionales(event) {
  event.preventDefault();
  const dz = document.getElementById('adic-dropzone');
  if (dz) {
    dz.style.borderColor = '#CBD5E1';
    dz.style.background = '#F8FAFC';
  }
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (file) procesarArchivoExcelAdicionales(file);
}
window.manejarDropExcelAdicionales = manejarDropExcelAdicionales;

function manejarSeleccionExcelAdicionales(input) {
  const file = input && input.files && input.files[0];
  if (file) procesarArchivoExcelAdicionales(file);
  if (input) input.value = '';
}
window.manejarSeleccionExcelAdicionales = manejarSeleccionExcelAdicionales;

function procesarArchivoExcelAdicionales(file) {
  if (!window.XLSX) {
    mostrarToast('No se pudo cargar la librería de Excel (SheetJS). Verificá tu conexión a internet.');
    return;
  }

  _adicionalesFileName = file.name;
  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        mostrarToast('El archivo Excel no contiene hojas válidas.');
        return;
      }
      const worksheet = workbook.Sheets[firstSheetName];
      const matrix = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: true, defval: '' });

      const rows = [];
      let filasOmitidasSinCuit = 0;
      for (let i = 0; i < matrix.length; i++) {
        const fila = matrix[i] || [];
        const cuit = normalizarCuitExcel(fila[0]);
        const rs = (fila[1] !== null && fila[1] !== undefined) ? String(fila[1]).trim() : '';
        // Omitir siempre las filas donde la Columna A (CUIT) esté en blanco
        if (!cuit) {
          if (rs) filasOmitidasSinCuit++;
          continue;
        }
        rows.push({ cuit, rs });
      }
      _adicionalesOmitidasSinCuit = filasOmitidasSinCuit;

      if (rows.length === 0) {
        mostrarToast('No se encontraron filas con datos en las columnas A y B del archivo.');
        return;
      }

      _adicionalesRawRows = rows;

      // Auto-detectar si la primera fila es encabezado
      const chkHeader = document.getElementById('adic-omitir-encabezado');
      if (chkHeader) {
        chkHeader.checked = esFilaEncabezadoAdicionales(rows[0]);
      }

      const infoBox = document.getElementById('adic-archivo-info');
      const nameEl = document.getElementById('adic-archivo-nombre');
      if (infoBox) infoBox.style.display = 'block';
      if (nameEl) nameEl.textContent = _adicionalesFileName;

      renderPreviewAdicionales();
    } catch (err) {
      console.error('Error al leer Excel de Adicionales:', err);
      mostrarToast('Error al leer el archivo Excel. Verificá que sea un .xls, .xlsx o .csv válido.');
    }
  };
  reader.readAsArrayBuffer(file);
}

function obtenerEmpresasAdicionalesProcesadas() {
  const chkHeader = document.getElementById('adic-omitir-encabezado');
  const omitir = chkHeader ? chkHeader.checked : false;
  return omitir ? _adicionalesRawRows.slice(1) : _adicionalesRawRows.slice();
}

function renderPreviewAdicionales() {
  const empresas = obtenerEmpresasAdicionalesProcesadas();
  const badge = document.getElementById('adic-conteo-badge');
  const tbody = document.getElementById('adic-preview-tbody');
  const alertaNd = document.getElementById('adic-alerta-nd');
  const btnGen = document.getElementById('btn-generar-informe-adicionales');

  if (badge) {
    const extraOmitidas = _adicionalesOmitidasSinCuit > 0
      ? ` (${_adicionalesOmitidasSinCuit} sin CUIT omitidas)`
      : '';
    badge.textContent = `${empresas.length} ${empresas.length === 1 ? 'empleador' : 'empleadores'}${extraOmitidas}`;
  }

  // Verificar si hay celdas con #N/D o vacías
  const conProblema = empresas.filter(r => !r.rs || /^#(n\/d|n\/a|ref!|value!)/i.test(r.rs));
  if (alertaNd) {
    if (conProblema.length > 0) {
      alertaNd.style.display = 'block';
      alertaNd.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="margin-right:4px;"></i> Atención: se detectaron <strong>${conProblema.length}</strong> fila(s) con Razón Social vacía o error de fórmula (ej. <code>#N/D</code>). Se mostrarán tal cual en el informe salvo que las corrijas en el Excel.`;
    } else {
      alertaNd.style.display = 'none';
    }
  }

  if (tbody) {
    const previewList = empresas.length <= 12
      ? empresas.map((r, i) => ({ idx: i + 1, ...r }))
      : [
          ...empresas.slice(0, 6).map((r, i) => ({ idx: i + 1, ...r })),
          { separador: true, ocultas: empresas.length - 9 },
          ...empresas.slice(-3).map((r, i) => ({ idx: empresas.length - 2 + i, ...r }))
        ];

    tbody.innerHTML = previewList.map(item => {
      if (item.separador) {
        return `<tr style="background:#F8FAFC;"><td colspan="3" style="padding:5px 8px;text-align:center;color:#64748B;font-style:italic;">... ${item.ocultas} empleadores más ...</td></tr>`;
      }
      return `<tr style="border-bottom:1px solid #F1F5F9;">
        <td style="padding:4px 8px;color:#64748B;font-family:'IBM Plex Mono',monospace;">${item.idx}</td>
        <td style="padding:4px 8px;font-family:'IBM Plex Mono',monospace;color:#0F4C5C;">${escapeHtml(item.cuit)}</td>
        <td style="padding:4px 8px;color:#1E293B;">${escapeHtml(item.rs)}</td>
      </tr>`;
    }).join('');
  }

  if (btnGen) {
    const habilitado = empresas.length > 0;
    btnGen.disabled = !habilitado;
    btnGen.style.opacity = habilitado ? '1' : '0.5';
    btnGen.style.cursor = habilitado ? 'pointer' : 'not-allowed';
  }
}
window.renderPreviewAdicionales = renderPreviewAdicionales;

function generarInformeAdicionalesPdf() {
  const empresas = obtenerEmpresasAdicionalesProcesadas();
  if (!empresas.length) {
    mostrarToast('Primero subí un archivo Excel con al menos una empresa.');
    return;
  }

  const mes = (document.getElementById('adic-mes')?.value || 'Octubre').trim();
  const anio = (document.getElementById('adic-anio')?.value || '2026').trim();
  const capTexto = (document.getElementById('adic-capacitacion-texto')?.value || 'protección de brazos manos y pies').trim();
  const accionDoc = (document.getElementById('adic-accion-doc')?.value || 'control de estado de botiquín de primeros auxilios').trim();
  const temarioTitulo = (document.getElementById('adic-temario-titulo')?.value || 'Protección de brazos, manos y pies:').trim();
  const temarioRaw = document.getElementById('adic-temario-items')?.value || '';
  const temarioItems = temarioRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  const firmanteTipo = document.getElementById('adic-firmante-select')?.value || 'julieta';
  let firmanteNombre = 'Maria Julieta Lopez';
  let firmaImgSrc = '';
  let firmaIncluyeNombre = false;

  if (firmanteTipo === 'guido') {
    firmanteNombre = 'Ing. Guido J. Dragani';
    firmaImgSrc = (window.ASSETS_REPORTE && window.ASSETS_REPORTE.firmaGuidoDragani) || 'assets/firma_guido_dragani_trimmed.png';
  } else if (firmanteTipo === 'julieta') {
    firmanteNombre = 'Maria Julieta Lopez';
    firmaImgSrc = (window.ASSETS_REPORTE && window.ASSETS_REPORTE.firmaMariaJulietaLopez) || 'assets/firma_maria_julieta_lopez.png';
    firmaIncluyeNombre = true;
  } else {
    firmanteNombre = (document.getElementById('adic-firmante-custom-nombre')?.value || 'Responsable HyS').trim();
    firmaImgSrc = localStorage.getItem(STORAGE_KEY_FIRMA_ADICIONALES) || '';
  }

  const logoCS = (window.ASSETS_REPORTE && window.ASSETS_REPORTE.logoColoniaSuiza) || 'assets/logo_colonia_suiza_trimmed.png';
  const contactoCS = (window.ASSETS_REPORTE && window.ASSETS_REPORTE.contactoColoniaSuiza) || 'assets/contacto_colonia_suiza_trimmed.png';

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    mostrarToast('Habilitá los pop-ups en tu navegador para ver y descargar el informe PDF.');
    return;
  }

  const filasEmpleadoresHtml = empresas.map(emp => `
    <li class="emp-item">
      <span class="emp-bullet">&bull;</span>
      <span class="emp-cuit">${escapeHtml(emp.cuit)}</span>
      <span class="emp-rs">${escapeHtml(emp.rs)}</span>
    </li>
  `).join('');

  const itemsTemarioHtml = temarioItems.map(item => `
    <li class="temario-item">${escapeHtml(item)}</li>
  `).join('');

  const firmaHtml = firmaImgSrc
    ? `<img src="${firmaImgSrc}" alt="Firma ${escapeHtml(firmanteNombre)}" class="firma-img" style="${firmaIncluyeNombre ? 'max-height:92px;' : ''}" />`
    : `<div class="firma-linea-placeholder"></div>`;
  const firmaNombreHtml = firmaIncluyeNombre
    ? ''
    : `<div class="firma-nombre">${escapeHtml(firmanteNombre)}</div>`;

  const tituloDoc = `DETALLE SOBRE ADICIONALES HyS — ${mes} ${anio}`;

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(tituloDoc)}</title>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 16mm 14mm 16mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Calibri', 'Arial', 'Helvetica Neue', sans-serif;
      color: #111111;
      margin: 0;
      padding: 0;
      background: #E2E8F0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page-sheet {
      max-width: 210mm;
      margin: 18px auto;
      background: #ffffff;
      padding: 12mm 16mm 16mm 16mm;
      box-shadow: 0 4px 20px rgba(0,0,0,0.12);
      border-radius: 2px;
    }
    @media print {
      body { background: #ffffff !important; }
      .page-sheet {
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }
      .no-print { display: none !important; }
    }

    /* Estructura de tabla para repetir membrete en TODAS las páginas */
    .print-layout {
      width: 100%;
      border-collapse: collapse;
      border: 0;
    }
    .print-layout > thead {
      display: table-header-group;
    }
    .print-layout > thead > tr > td,
    .print-layout > tbody > tr > td {
      padding: 0;
      border: 0;
      vertical-align: top;
    }
    .header-membrete {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      width: 100%;
      padding-bottom: 10px;
    }
    .header-logo {
      height: 58px;
      width: auto;
      display: block;
    }
    .header-contacto {
      height: 44px;
      width: auto;
      display: block;
      margin-top: 4px;
    }

    /* Título principal */
    .doc-title {
      text-align: center;
      font-size: 21px;
      font-weight: 700;
      line-height: 1.35;
      margin: 18px 0 22px 0;
      color: #000000;
    }

    /* Subtítulo Empleadores */
    .section-empleadores {
      font-size: 13.5px;
      font-weight: 700;
      text-decoration: underline;
      margin: 0 0 18px 26px;
      color: #000000;
    }

    /* Lista de empleadores con viñeta, CUIT y Razón Social */
    .emp-list {
      list-style: none;
      margin: 0 0 22px 62px;
      padding: 0;
      font-size: 12.2px;
      line-height: 1.38;
      color: #111111;
    }
    .emp-item {
      display: flex;
      align-items: flex-start;
      margin-bottom: 2px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .emp-bullet {
      width: 18px;
      flex-shrink: 0;
      font-weight: 700;
      text-align: left;
    }
    .emp-cuit {
      width: 102px;
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.1px;
    }
    .emp-rs {
      flex: 1;
      min-width: 0;
      word-break: break-word;
    }

    /* Sección final de adicionales */
    .cierre-section {
      margin: 22px 26px 0 26px;
      font-size: 12.8px;
      line-height: 1.48;
      color: #111111;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .cierre-section p {
      margin: 0 0 14px 0;
    }
    .cierre-lista-num {
      margin: 0 0 16px 0;
      padding: 0;
      list-style: none;
    }
    .cierre-lista-num li {
      margin-bottom: 2px;
    }
    .temario-titulo {
      font-weight: 700;
      margin: 18px 0 12px 0;
      font-size: 13px;
    }
    .temario-list {
      margin: 0 0 20px 24px;
      padding-left: 16px;
      list-style-type: disc;
      font-size: 12.5px;
      line-height: 1.46;
    }
    .temario-item {
      margin-bottom: 2px;
      page-break-inside: avoid;
      break-inside: avoid;
    }

    /* Bloque de firma */
    .firma-bloque {
      margin-top: 26px;
      text-align: center;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .firma-img {
      max-height: 68px;
      width: auto;
      display: block;
      margin: 0 auto 4px auto;
    }
    .firma-linea-placeholder {
      width: 170px;
      height: 46px;
      border-bottom: 1px solid #475569;
      margin: 0 auto 6px auto;
    }
    .firma-nombre {
      font-size: 12.5px;
      color: #1F2937;
      font-weight: 500;
    }
  </style>
</head>
<body>
  <!-- Barra flotante de acciones -->
  <div class="no-print" style="position:fixed;top:14px;right:16px;z-index:9999;display:flex;align-items:center;gap:8px;background:rgba(15,76,92,0.95);padding:8px 12px;border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,0.25);font-family:system-ui,-apple-system,sans-serif;">
    <span style="color:#E3EDEF;font-size:12px;padding-right:6px;border-right:1px solid rgba(255,255,255,0.2);">
      <strong>${empresas.length}</strong> empleadores · ${escapeHtml(mes)} ${escapeHtml(anio)}
    </span>
    <button onclick="window.print()" style="background:#22C55E;color:#fff;border:none;padding:7px 14px;border-radius:4px;font-weight:700;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;">
      <i class="fa-solid fa-print"></i> Imprimir / Guardar como PDF
    </button>
    <button onclick="window.close()" style="background:#fff;color:#0F4C5C;border:none;padding:7px 12px;border-radius:4px;font-weight:600;font-size:12px;cursor:pointer;">
      Cerrar
    </button>
  </div>

  <div class="page-sheet">
    <table class="print-layout">
      <thead>
        <tr>
          <td>
            <div class="header-membrete">
              <img src="${logoCS}" class="header-logo" alt="Colonia Suiza" />
              <img src="${contactoCS}" class="header-contacto" alt="Contacto Colonia Suiza" />
            </div>
          </td>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <div class="doc-title">
              DETALLE SOBRE ADICIONALES HyS,<br>
              ${escapeHtml(mes)} ${escapeHtml(anio)}.
            </div>

            <div class="section-empleadores">Empleadores:</div>

            <ul class="emp-list">
              ${filasEmpleadoresHtml}
            </ul>

            <div class="cierre-section">
              <p>Los adicionales incluyen 3 secciones:</p>
              <ul class="cierre-lista-num">
                <li>1- Capacitaciones básicas.</li>
                <li>2-Actualización de documentación.</li>
                <li>3-Asesoramiento personalizado.</li>
              </ul>

              <p>
                Para todas empresas, se cumplió con el punto 3, punto incluido en todos los meses del plan y se realizó una de las capacitaciones planteadas en el punto 1, ${escapeHtml(capTexto)}, a su vez, se llevó a cabo una de las acciones del punto 2, ${escapeHtml(accionDoc)}.
              </p>

              ${temarioTitulo ? `<div class="temario-titulo">${escapeHtml(temarioTitulo)}</div>` : ''}

              ${itemsTemarioHtml ? `<ul class="temario-list">${itemsTemarioHtml}</ul>` : ''}

              <div class="firma-bloque">
                ${firmaHtml}
                ${firmaNombreHtml}
              </div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();

  cerrarModal('modal-informe-adicionales');
}
window.generarInformeAdicionalesPdf = generarInformeAdicionalesPdf;


