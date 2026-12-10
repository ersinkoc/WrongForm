# ADR 1298 — Katılımcı derlemesinde iOS 16.0'ı hedefle

Durum: Kabul edildi

## Bağlam

Katılımcı desteği iOS 16.0 ile başlar. Vite 8 varsayılan uygulama hedefini iOS 16.4'e yükseltti. Paylaşılan tarayıcı modülleri de iOS için bir hedef belirtmeden ES2023 üretiyordu.

## Karar

Katılımcı Vite derlemesinde mevcut tarayıcı hedefleri içinde iOS alt sınırını 16.0 olarak sabitle. Paylaşılan modülleri ES2023 ve iOS 16.0'ın ortak sözdizimine derle. Paket bütünlüğünü üretilen dosyalardan mevcut yordamla hesapla.

## Sonuçlar

JavaScript çıktısı hedef tarayıcının sözdizimine uyarlanır. Yerel import map bulunmadığında kullanılacak modül yolu ADR 1297'de ele alınır. Paketlenmiş runtime ve paylaşılan modüller mevcut tarayıcı ve Lighthouse provalarından geçer.
