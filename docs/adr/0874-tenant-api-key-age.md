# ADR 0874 — Kuruluş API anahtarı yaş sınırı

Durum: Kabul edildi

## Bağlam

Kuruluş politikası normal API anahtarına gün cinsinden azami yaş verebilir. Eski anahtarların bir kısmının bitiş tarihi yoktur.

## Karar

Oluşturma sınırı veritabanının oluşturma zamanına göre hesaplar. Yönetici daha erken son kullanma tarihi seçebilir. Politika değişikliği daha uzun süreli etkin anahtarların bitişini aynı işlemde kısaltır. Kimlik katmanı etkin sınırı her doğrulamada da denetler.

## Sonuçlar

Bitiş tarihi olmayan anahtarlar da sınır içindedir. Ayarı gevşetmek önceki bitişleri değiştirmez. SCIM belirteçleri kendi yaşam döngülerini kullanır.
