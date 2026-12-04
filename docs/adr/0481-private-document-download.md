# ADR 0481 — Kuruluş belgesine özel indirme

Durum: Kabul edildi

## Bağlam

Yanıt belgesi, kaynak ait olduğu çalışma alanına erişen kuruluş üyeleri tarafından indirilir. Bir bağlantı verildikten sonra üyelik, yanıt durumu veya belge geçerliliği değişebilir.

## Karar

Liste, ayrıntı ve indirme etkin çalışma alanında hem `submissions:read` hem `documents:read` gerektirir. Silinmiş veya anonimleştirilmiş yanıtın belgesi listelenmez. İptal edilmiş belge üstverisi gösterilebilir ve dosyası indirilemez.

İndirme, genel depolama erişiminden ayrı, beş dakikalık bir imza alanı kullanır. İndirme ucu güncel yetkileri, imzayı, temiz dosya durumunu ve dosyanın kayıtlı SHA-256 ilişkisini denetler. PDF aynı origin'den ek olarak sunulur.

## Sonuçlar

Hazırlanmış dosyanın bağlantısı güncel yetkiyi atlayamaz. Üstveri ve PDF içeriği kuruluş dışına açılmaz.
