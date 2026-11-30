# 0103 — Tenant eklenti ayarlarını düzenleme

Durum: Kabul edildi

## Bağlam

Eklentiler farklı JSON Schema biçimleri yayınlar. Tenant ayarı yazımı nesnenin tamamını değiştirir. Aynı eklenti üzerinde iki yönetici eşzamanlı çalışabilir.

## Karar

Editör ayrıntıda güçlü ETag alır ve PATCH ile gönderir. ETag tenant, kurulum adayı ve güncel gösterime bağlıdır. Basit JSON Schema alanları tipli kontrol kullanır. İç içe veya birleşimli biçimler JSON metniyle düzenlenebilir. Boş override gereksinimleri ve platform varsayılanları çalışan eklentinin vld şeması tarafından değerlendirilir. Sır formu yalnız adı ve atanmış durumunu okur.

## Sonuçlar

Eski bir form daha yeni ayarları örtemez. Boş, null ve devralınan değerler ayrı kalır. Karmaşık veya genişletilmiş yapılandırma basit editörle kaybolmaz.
