# ADR 0878 — Dizin eşleme seçenekleri

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi, grup kimliği veya rol anahtarı kopyalamadan eşleme oluşturabilmeli.

## Karar

Kuruluş yönetim oturumu yalnız kendi etkin gruplarının ad ve kimliklerini arar, sayfalar ve tekil olarak okur. Rol listesi kullanıcının devredebildiği, dizin için uygun etkin yerel rollerle sınırlıdır. Seçenek sorguları dizin belirteci istemez. Kayıt işlemi yetkiyi yeniden doğrular.

## Sonuçlar

Arayüz grup adını ve yerel rolü gösterebilir. Seçenek yanıtları e-posta, üye kimliği ve belirteç içermez.
