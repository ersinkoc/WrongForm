# ADR 0677 — Yanıt analizi hatasında sonraki işlemi göster

Durum: Kabul edildi

## Bağlam

Analiz önizlemesi her hata sonrasında yanıtı yenilemeyi önerir. Yerel model hatası veya aylık kota bu işlemle düzelmez.

## Karar

Yenileme yalnız eski yanıt revizyonu için görünür. Eski revizyonla yeni analiz istekleri yenilenene kadar durur. Geçersiz veri, kota ve model hatası Türkçe ve İngilizce ayrı açıklanır. Model hatasında mevcut analiz denetimi yeniden kullanılabilir.

## Sonuçlar

Kullanıcı doğru işlemi aynı sekmede görür. Önizleme isteğinin yetki, saklama ve revizyon kuralları mevcut API tarafından uygulanır.
