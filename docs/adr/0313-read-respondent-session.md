# ADR 0313 — Dolduran oturumunu kendi kanıtıyla aç

Durum: Kabul edildi

## Bağlam

Sayfa tekrar açıldığında dolduran, başladığı yayın sürümünü ve mevcut taslağını görür. Yönetim oturumu bu erişime dönüşmez.

## Karar

Oturum rotası `Authorization: Bearer rs_…` kanıtını yol kimliğiyle eşleştirir. Platform okuması yalnız tenant kimliğini bulur. Tenant transaction'ı token özetini, süreyi ve etkin tenant durumunu tekrar kontrol eder. Kayıtlı yayın versiyonu korunur. Duraklatılmış, kapanmış, tükenmiş veya iptal edilmiş bağlantı cevap vermez.

Oturum erişiminde son görülme zamanı ilerler. Devam etkinse son tarih ilk oturumda sabittir. Devam kapalıysa 24 saat hareketsizlik sınırı uzar. Başlangıç, bağlantı bağlamı ve taslak yalnız geçerli oturum kanıtıyla ve önbelleksiz döner.

## Sonuçlar

Yeni bir yayın eski oturumun şemasını değiştirmez. Süresi biten ve eşleşmeyen kanıtlar aynı kimlik hatasını alır.
