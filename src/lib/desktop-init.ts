// Muss als erstes Modul geladen werden, damit alle Bibliotheken die Desktop-Netzwerkbrücke nutzen.
import { installDesktopFetch } from './desktop';

installDesktopFetch();
