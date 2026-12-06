# ADR 0522 — Formdan açılan PDF tasarımcısı

Durum: Kabul edildi

## Bağlam

Formun belge tasarımı aynı yerleşim eklentisinden yararlanmalı ve yayımlanmamış düzenlemeleri gerçek sayfalarda gösterebilmelidir.

## Karar

`pdfLayouts.registerEditor` yerleşime başlangıç tanımı ve düzenleyici bağlar. Yönetim uygulaması etkin kuruluşun builder paketini yükler. Formun kaydedilmiş şemasından açılan çalışma kopyası gerçek PDF önizlemesi alır. PNG sayfaları mevcut içerik güvenlik ilkesiyle uyumlu canvas üzerinde çizilir. Yayımlama, belge API'sinin yeni kayıt ve ETag akışını kullanır.

## Sonuçlar

Yönetici formdan doğrudan belge tasarımına gider. Şablon modeli, başlangıcı ve blok düzenleyicisi yerleşim eklentisinde kalır.
