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
