# ADR 0782 — Eskale görev bildirimi

Durum: Kabul edildi

## Bağlam

SLA nedeniyle yeni bir görev alan üye, görev zilinde atamanın nedenini görebilmelidir.

## Karar

Yeni görevin mevcut oluşturma olayına isteğe bağlı eskalasyon nedeni eklenir. Uygulama zili aynı olayı bir kez işler ve yalnız etkin, yetkili yeni görev sahibine eskalasyon bildirimi verir. Kaynak görevin denetim olayı korunur.

## Sonuçlar

Normal atamalar ve eski olaylar aynı şekilde işlenir. Eskalasyon bildirimleri mevcut uygulama kanalı tercihini ve çalışma alanı kapsamını kullanır.
