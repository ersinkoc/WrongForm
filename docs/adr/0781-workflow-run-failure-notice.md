# ADR 0781 — Akış çalıştırması başarısızlık bildirimi

Durum: Kabul edildi

## Bağlam

Bir çalıştırma deneme sınırını aşınca yayın sahibi başarısız işi yanıt kutusunda inceleyebilir.

## Karar

- Başarısız olayı sabit akış yayınını ve kaynak yanıtı çözer. Yayını yapan etkin üye veya API anahtarının etkin sahibi, kaynak çalışma alanını okuyabilmeli ve akışı yönetebilmelidir.
- Kanal tercihi açık ise olay başına tek uygulama bildirimi oluşturulur. Mevcut canlı yenileme kullanılır.
- Bildirim kaynak yanıt ve run kimliklerini taşır. Hata ayrıntısı ve form değerleri bildirim verisine girmez.

## Sonuçlar

Yayın sahibi yanıtın akış bölümünden kayıtlı iş durumunu açabilir.
