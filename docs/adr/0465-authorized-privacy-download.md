# ADR 0465 — Kişisel veri paketini güncel yetkiyle indir

Durum: Kabul edildi

## Bağlam

Kişisel veri paketi birden fazla formun yanıtlarını ve eklerini içerebilir. Kuruluşun yetkilisi dosyayı tamamlandıktan sonra yedi gün boyunca alabilmelidir.

## Karar

Kuruluş kapsamındaki `gdpr:manage` yetkisi en fazla beş dakikalık bağlantı alır. Bağlantı aynı origin’de ilgili talebin indirme yolunu ve kişisel veri paketine ayrılmış imzayı taşır. İndirmede oturum veya API anahtarının güncel yetkisi, etkin kuruluş, tamamlanmış talebe ait temiz dosya, dosya süresi ve imza doğrulanır. Genel dosya uçları kişisel veri paketlerini kapsam dışı bırakır.

## Sonuçlar

ZIP özel depodan akıtılır, tek bayt aralığını destekler ve önbelleğe alınmaz. Yedi günlük sürenin bitmesi indirmeyi kapatır. Erişim süresi depoda fiziksel silme başlatmaz.
