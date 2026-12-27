"use client";

import { useSyncExternalStore } from "react";

export type Locale = "en" | "es" | "de" | "fr";
export const SUPPORTED_LOCALES: readonly Locale[] = ["en", "es", "de", "fr"] as const;
const STORAGE_KEY = "fmc_locale";
const EVENT_NAME = "fmc:locale-change";

let currentLocale: Locale = "en";

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(next: Locale): void {
  if (!SUPPORTED_LOCALES.includes(next)) return;
  currentLocale = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  }
}

function readBrowserLocale(): Locale {
  if (typeof window === "undefined") return "en";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) as Locale | null;
    return raw && SUPPORTED_LOCALES.includes(raw) ? raw : currentLocale;
  } catch {
    return currentLocale;
  }
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  currentLocale = readBrowserLocale();
  window.addEventListener(EVENT_NAME, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT_NAME, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, () => "en");
}

export const MESSAGES: Record<Exclude<Locale, "en">, Record<string, string>> = {
  es: {
    "Blueprints": "Plantillas",
    "Budgets": "Presupuestos",
    "Git workflows": "Flujos Git",
    "Workflow builder": "Constructor de flujos",
    "Hybrid search": "Búsqueda híbrida",
    "Reports": "Informes",
    Workspace: "Espacio de trabajo",
    Fleet: "Flota",
    Insights: "Análisis",
    System: "Sistema",
    Overview: "Resumen",
    "Launch wizard": "Asistente de lanzamiento",
    Coordinator: "Coordinador",
    Projects: "Proyectos",
    "Task board": "Tablero de tareas",
    Queue: "Cola",
    Pipelines: "Flujos de trabajo",
    Approvals: "Aprobaciones",
    Chat: "Chat",
    Directives: "Directivas",
    Reviews: "Revisiones",
    Schedules: "Programaciones",
    Standup: "Reunión diaria",
    Agents: "Agentes",
    Live: "En vivo",
    Roster: "Plantilla",
    Leases: "Concesiones",
    Artifacts: "Artefactos",
    Memory: "Memoria",
    Knowledge: "Conocimiento",
    Skills: "Habilidades",
    Voice: "Voz",
    Office: "Oficina",
    Notifications: "Notificaciones",
    Search: "Buscar",
    Refusals: "Rechazos",
    Git: "Git",
    "Audit log": "Registro de auditoría",
    Usage: "Uso",
    Settings: "Ajustes",
    "Alert rules": "Reglas de alerta",
    Providers: "Proveedores",
    Integrations: "Integraciones",
    "Issue import": "Importar incidencias",
    Security: "Seguridad",
    "MCP access": "Acceso MCP",
    "ChatGPT tunnel": "Túnel de ChatGPT",
    "Connect agent": "Conectar agente",
    Docs: "Documentación",
  },
  de: {
    "Blueprints": "Vorlagen",
    "Budgets": "Budgets",
    "Git workflows": "Git-Workflows",
    "Workflow builder": "Workflow-Builder",
    "Hybrid search": "Hybridsuche",
    "Reports": "Berichte",
    Workspace: "Arbeitsbereich",
    Fleet: "Flotte",
    Insights: "Einblicke",
    System: "System",
    Overview: "Übersicht",
    "Launch wizard": "Start-Assistent",
    Coordinator: "Koordinator",
    Projects: "Projekte",
    "Task board": "Aufgabenboard",
    Queue: "Warteschlange",
    Pipelines: "Workflows",
    Approvals: "Freigaben",
    Chat: "Chat",
    Directives: "Anweisungen",
    Reviews: "Überprüfungen",
    Schedules: "Zeitpläne",
    Standup: "Tagesstand",
    Agents: "Agenten",
    Live: "Live",
    Roster: "Mannschaft",
    Leases: "Zuteilungen",
    Artifacts: "Artefakte",
    Memory: "Speicher",
    Knowledge: "Wissen",
    Skills: "Fähigkeiten",
    Voice: "Stimme",
    Office: "Büro",
    Notifications: "Benachrichtigungen",
    Search: "Suche",
    Refusals: "Ablehnungen",
    Git: "Git",
    "Audit log": "Prüfprotokoll",
    Usage: "Nutzung",
    Settings: "Einstellungen",
    "Alert rules": "Alarmregeln",
    Providers: "Anbieter",
    Integrations: "Integrationen",
    "Issue import": "Issue-Import",
    Security: "Sicherheit",
    "MCP access": "MCP-Zugriff",
    "ChatGPT tunnel": "ChatGPT-Tunnel",
    "Connect agent": "Agent verbinden",
    Docs: "Dokumentation",
  },
  fr: {
    "Blueprints": "Modèles",
    "Budgets": "Budgets",
    "Git workflows": "Flux Git",
    "Workflow builder": "Constructeur de flux",
    "Hybrid search": "Recherche hybride",
    "Reports": "Rapports",
    Workspace: "Espace de travail",
    Fleet: "Flotte",
    Insights: "Analyses",
    System: "Système",
    Overview: "Vue d'ensemble",
    "Launch wizard": "Assistant de lancement",
    Coordinator: "Coordinateur",
    Projects: "Projets",
    "Task board": "Tableau des tâches",
    Queue: "File d'attente",
    Pipelines: "Flux de travail",
    Approvals: "Approbations",
    Chat: "Discussion",
    Directives: "Directives",
    Reviews: "Révisions",
    Schedules: "Planifications",
    Standup: "Point quotidien",
    Agents: "Agents",
    Live: "En direct",
    Roster: "Effectif",
    Leases: "Attributions",
    Artifacts: "Artefacts",
    Memory: "Mémoire",
    Knowledge: "Connaissances",
    Skills: "Compétences",
    Voice: "Voix",
    Office: "Bureau",
    Notifications: "Notifications",
    Search: "Recherche",
    Refusals: "Refus",
    Git: "Git",
    "Audit log": "Journal d'audit",
    Usage: "Utilisation",
    Settings: "Paramètres",
    "Alert rules": "Règles d'alerte",
    Providers: "Fournisseurs",
    Integrations: "Intégrations",
    "Issue import": "Import d'incidents",
    Security: "Sécurité",
    "MCP access": "Accès MCP",
    "ChatGPT tunnel": "Tunnel ChatGPT",
    "Connect agent": "Connecter un agent",
    Docs: "Documentation",
  },
};

export function t(key: string, fallback?: string, locale?: Locale): string {
  const loc = locale ?? getLocale();
  if (loc === "en") return fallback ?? key;
  return MESSAGES[loc]?.[key] ?? fallback ?? key;
}
