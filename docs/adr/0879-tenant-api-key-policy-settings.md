# ADR 0879 — Kuruluş API anahtarı yaş sınırı ayarı

Durum: Kabul edildi

## Bağlam

API anahtarı yaş sınırı uygulanıyor. Kuruluş yöneticisi bu sınırı yönetim ekranında güvenle düzenleyebilmeli.

## Karar

Kuruluş yönetim oturumu, gün cinsinden sınırı güncel ETag ile kaydeder. Boş değer yeni anahtarlar için sınırı kaldırır. Mevcut kısaltılmış bitişler ve politikanın diğer alanları korunur. Ekran değişikliğin mevcut anahtarlara etkisini belirtir ve kayıttan sonra listeyi yeniler.

## Sonuçlar

Yönetici anahtar oluşturma ve süre kontrolünü aynı sayfada yapabilir. Sınır kaldırıldığında daha önce sona ermiş anahtarlar geçerli hâle gelmez.
