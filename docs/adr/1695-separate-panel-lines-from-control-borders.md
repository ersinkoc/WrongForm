# 1695 — Yönetim panelinde çizgi ve denetim kenarını ayır

Durum: Kabul edildi

## Bağlam

Kart, tablo ve ayırıcı çizgileri form denetimleriyle aynı kenar rengini kullanıyordu. Denetim kenarı 3:1 karşıtlık ister, bu yüzden her kutu koyu çerçeveli görünüyordu. Yönetim menüsü on beş ayarı tek listede veriyordu. Bir formun sayfaları arasında ortak gezinme yoktu.

## Karar

- `--wf-color-control-border` token'ı eklenir ve varsayılan olarak `--wf-color-border` değerini alır. Girdi, seçim, onay kutusu ve ikincil düğme bunu kullanır. Yönetim paneli yalnız `--wf-color-border` değerini yumuşatır. Katılımcı temaları değişmez.
- Fare kullanan geniş ekranlarda panel yazısı 14 pikseldir. Dokunmatik ekranlarda 16 piksel kalır, çünkü iOS daha küçük girdilere yakınlaşır.
- Kuruluş menüsü Kuruluş, Erişim, Entegrasyon ve veri, Uyumluluk gruplarına ayrılır. Sayfa adresleri değişmez.
- Dil seçimi ve çıkış hesap menüsüne taşınır. Giriş ve tam ekran düzenleyici sayfalarında çıkış düğmesi yerinde kalır.
- Bir formun ayrıntı, yanıt, analitik ve akış sayfaları izinlere göre ortak sekme gösterir.
- Yalnız panelin kullandığı ikonlar `apps/admin/src/icons.tsx` içindedir. Böylece katılımcıların indirdiği ortak pakete girmez.

## Sonuçlar

Yeni sayfalar tutarlı görünümü token'lardan alır. Eklenti arayüzleri denetim kenarı için yeni token'ı kullanmalıdır.
