@echo off
chcp 65001 >nul
rem Kassapro v internete (dlya Yandex Edy i onlayn-zakazov) cherez Cloudflare Tunnel.
rem Odin raz: 1) domen dobavlen v Cloudflare  2) cloudflared ustanovlen  3) tunnel sozdan (sm. README, razdel "Yandex Eda").
rem Posle etogo: cloudflared service install <TOKEN>  - tunnel budet rabotat sam, etot fayl ne nuzhen.
where cloudflared >nul 2>nul || winget install -e --id Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:3000
