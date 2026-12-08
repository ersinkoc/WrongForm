# ADR 0835 — Yanıt zarflarını etkin veri anahtarıyla yeniden şifrele

Durum: Kabul edildi

## Bağlam

Yeni yazımlar etkin kuruluş veri anahtarını kullanır. Önceki sürümler mevcut yanıtları açmak için saklanır.

## Karar

Kuruluşa özel, sınırlı bir işlemde eski sürümdeki yanıt satırlarını `FOR UPDATE SKIP LOCKED` ile seç. Yalnız zarfı ve veri anahtarı sürümünü güncelle. Etkin anahtar seçildikten sonra işlem sonuna dek anahtar satırını paylaşım kilidiyle tut. Başarılı grubu yanıt kimlikleri ve hedef sürümle denetle.

## Sonuçlar

Aktif düzenlemelerle paralel çalışır. Bir zarf açılamazsa grubun tamamı geri alınır. Makbuz ve dosya zarfları farklı biçimlere sahiptir. Eski anahtar sürümleri okunabilir kalır.
