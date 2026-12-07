# ADR 0744 — Akış adımının kalıcı yeniden denemeleri

Durum: Kabul edildi

## Bağlam

İç adım hata verirse kısmi veritabanı yazıları geri alınmalı ve aynı işin tekrar teslimi bir sonraki denemeyi çoğaltmamalıdır.

## Karar

İşçi, etkin token ve iş denemesi için çalıştırmayı kilitler. Adımı bir SQL savepoint içinde çalıştırır. Hata olursa savepoint geri alınır ve deneme kaydı ile bir sonraki iş komutu aynı işlemde yazılır. İlk hatadan sonraki beklemeler sırasıyla 1, 5 ve 30 dakikadır. Dördüncü hata motora sabit kodla iletilir. Kesilme sinyali alan işlem yeniden deneme kaydı yazmadan geri alınır.

## Sonuçlar

Tekrar teslim kayıtlı denemeyi yeniden çalıştırmaz. İşçinin durması planlanan işi kaybettirmez. Dahili hata mesajları ve yanıt verileri deneme kaydına yazılmaz.
