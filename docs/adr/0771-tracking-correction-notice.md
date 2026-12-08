# ADR 0771 — Takip sayfasından düzeltme e-postasına yönlendirme

Durum: Kabul edildi

## Bağlam

Takip bağlantısı paylaşılabilir. Düzeltme kanıtı özgün doğrulanmış alıcıya gönderilir ve yanıtı değiştirebilir.

## Karar

- Yayımlanmış akış ayarları etkin adımı kamuya açtığında takip ekranı açık düzeltme isteğini gösterir ve alıcıyı ayrı e-postadaki bağlantıya yönlendirir.
- Takip verisinde yalnız bekleyen istek işareti taşınır. Adres, işlem metni, seçilen alanlar ve düzenleme kanıtı ayrı düzeltme akışına aittir.
- Tamamlanmış, iptal edilmiş ve süresi bitmiş inceleme istekleri işareti kaldırır.

## Sonuçlar

Takip sayfası gerektiğinde sonraki işlemi gösterir. Düzenleme linki gönderim sırasında doğrulanmış e-posta adresine bağlıdır.
