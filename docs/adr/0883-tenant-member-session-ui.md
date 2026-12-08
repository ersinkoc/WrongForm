# ADR 0883 — Kuruluş üyesinin oturum ekranı

Durum: Kabul edildi

## Bağlam

Kuruluş sahibi başka bir üyenin aynı kuruluşa bağlı oturumlarını yönetim API'sinden kapatabiliyor.

## Karar

Üyeler ekranı Oturumlar düğmesini etkin sistem sahibine ve başka etkin üyelere gösterir. Oturum kutusu yöntem ve zamanları gösterir. Genel hesap güvenliğindeki kapatma onayı yeniden kullanılır. Kuruluş değişimi açık kutuyu kapatır.

## Sonuçlar

Sahip, oturumu açık cihazın kimliğini işlem öncesinde yöntem ve zamanla ayırt eder. Kapatılan oturum listeden düşer.
