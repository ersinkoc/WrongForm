# ADR 0302 — Varsayılan form bağlantısı ve tenant sınırı

Durum: Kabul edildi

## Bağlam

Paylaşılabilir adres formun slug değerinden üretilir. Eski formlar ve uygulama dışındaki başlangıç eklemeleri aynı kurala ihtiyaç duyar.

## Karar

Her formun bir varsayılan public bağlantısı vardır. Migration kayıtlı formları doldurur. Form ekleme ve slug değişimi bağlantıyı aynı PostgreSQL transaction'ında eşler. Bağlantının kimliği, kullanım sayısı ve durumu slug değişiminde korunur.

Bağlantı tablosu tenant RLS, aynı tenant'a ait form anahtarı ve kullanım sınırları kullanır. Public adres yalnız slug taşır. Diğer bağlantı türleri token'ın SHA-256 özetini saklar. Tek kullanımlık bağlantının sınırı birdir. Durumlar etkin, duraklatılmış ve iptal edilmiştir.

## Sonuçlar

Yayın öncesi public bağlantı hazırdır. Erişim denetimi yayını ve bağlantı durumunu birlikte göz önünde bulundurur. Form arşivi ve bağlantı iptali kayıtları korur.
