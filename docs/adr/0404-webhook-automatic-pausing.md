# ADR 0404 — Başarısız webhook teslimlerinde otomatik durdurma

Durum: Kabul edildi

## Bağlam

Bir uç nokta kalıcı olarak hatalı olduğunda yeni teslimler sorunu tekrarlar. Devam eden denemeler ve tek bir teslimin ara hataları ayrı değerlendirilmelidir.

## Karar

Etkin uç nokta, sonuçlanma sırasındaki ardışık `dead` teslimleri sayar. Başarılı teslim sayacı sıfırlar. Onuncu nihai hata, teslim kaydıyla aynı işlemde uç noktayı `disabled` yapar, revizyonu ilerletir ve `webhook.disabled` olayı yazar. Yönetici yeniden etkinleştirdiğinde sayaç sıfırlanır.

Bildirim işleyicisi etkin sistem sahibi üyelikleri için ayrı iş üretir. Gönderim anında etkin üyelik tekrar doğrulanır ve kurulum e-posta kanalı kullanılır. Bildirim, ayarlar bağlantısı ve uç nokta adını taşır.

## Sonuçlar

Duraklatılan uç nokta yeni veya bekleyen gönderim almaz. Bildirim için e-posta adresi olay kaydına eklenmez.
