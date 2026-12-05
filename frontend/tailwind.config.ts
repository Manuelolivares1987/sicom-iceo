import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Pillado Empresas - Colores corporativos
        pillado: {
          green: {
            // Manual de normas gráficas Pillado: verde #00953A
            50: '#e6f5ec',
            100: '#c2e8d0',
            200: '#8fd5ab',
            300: '#52bd80',
            400: '#1fa55b',
            500: '#00953A',
            600: '#007d31',
            700: '#006529',
            800: '#004f21',
            900: '#003d1a',
            // Semánticos (05-12-2026, WCAG 1.4.3): fondo sólido con letra blanca.
            // #00953A + blanco = 3,92:1 (no cumple 4,5:1); #007d31 = 5,28:1.
            solid: '#007d31',
            'solid-hover': '#006529', // 7,26:1
          },
          orange: {
            // Manual de normas gráficas Pillado: naranjo #FF6A00
            50: '#fff3ea',
            100: '#ffe1cc',
            200: '#ffc199',
            300: '#ff9d5c',
            400: '#ff8126',
            500: '#FF6A00',
            600: '#e05c00',
            700: '#b84b00',
            800: '#8f3a00',
            900: '#6b2c00',
            // #FF6A00 + blanco = 2,87:1; #b84b00 = 5,19:1.
            solid: '#b84b00',
            'solid-hover': '#8f3a00', // 7,52:1
          },
          // Negro corporativo del manual
          ink: '#232121',
        },
        // Semáforos operacionales
        semaforo: {
          rojo: '#DC2626',
          amarillo: '#F59E0B',
          verde: '#16A34A',
          azul: '#2563EB',
        },
        // ICEO clasificación
        iceo: {
          deficiente: '#DC2626',
          aceptable: '#F59E0B',
          bueno: '#16A34A',
          excelencia: '#7C3AED',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
    },
  },
  plugins: [],
}

export default config
