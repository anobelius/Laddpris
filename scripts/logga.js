"use strict";
/* Loggan: en blixt i en ring som är laddad till 80 %. Används av bygg.js (sidhuvudet) och bilder.js (ikoner,
 * favikoner och delningsbild), så att den är likadan överallt. Ritad på 32 × 32. */
const ring = 'cx="16" cy="16" r="13" fill="none" stroke="currentColor" stroke-width="3"';
module.exports = `<circle class="logo-spar" ${ring} opacity=".25"/>` +
  `<circle class="logo-ring" ${ring} stroke-linecap="round" pathLength="100" stroke-dasharray="80 100" transform="rotate(-90 16 16)"/>` +
  '<path class="logo-bolt" transform="translate(16 16) scale(.54) translate(-16 -16)" d="M18.5 3.5 7.5 18H14.5L13 28.5 24.5 14H17.3z" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>';
