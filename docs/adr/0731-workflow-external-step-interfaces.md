# ADR 0731 — Dış etkili akış adımlarının arayüzü

Durum: Kabul edildi

## Bağlam

Bildirim, belge, webhook ve model çağrıları işçinin işlem sınırında kalıcı yürütme ve mevcut kuruluş politikalarını gerektirir.

## Karar

Eklenti bu dört işi token’a bağlı konak arayüzünden ister. Konak mevcut belge, bildirim, güvenli webhook ve sınıflandırma hizmetlerini uygular. Webhook payload’ı yalnız seçili ifadelerden, seçim yoksa yanıt kimliğinden oluşur. Sınıf çıkışları bağlı form yayınından okunur. Açık son hata uygun `failed` sonucuna, geçici istisna işçinin yeniden denemesine gider.

## Sonuçlar

Eklenti doğrudan dış ağı veya ham secret değerlerini kullanmaz. Çalışan işin tekrar güvenliği konak uygulamasına aittir.
