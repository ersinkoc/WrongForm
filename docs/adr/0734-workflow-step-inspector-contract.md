# ADR 0734 — Akış adımı yapılandırma bileşenleri

Durum: Kabul edildi

## Bağlam

Adım yapılandırması palet ve grafik uygulamasından bağımsız olarak eklenti içinde düzenlenmelidir.

## Karar

Builder adım bileşeni seçili yapılandırmayı, kuruluş dilini, erişilebilir adım ve alan seçeneklerini, değişiklik geri çağrısını alır. Yerleşik bileşenler adım kimliği yerine okunabilir seçenekleri gösterir. Sunucu yayın denetimi yapılandırmayı yeniden doğrular.

## Sonuçlar

Bileşenler mevcut React, Radix ve Tailwind görsel temasıyla çalışır. Tasarımcı, düzenleme ve yayın durumunu kendisi yönetir.
