# ADR 0299 — Builder AI değerlendirme raporu

Durum: Kabul edildi

## Bağlam

Doğrulama döngüsünün biçimsel başarısı, önerinin kullanıcının istediği formu üretmesini garanti etmez. Tekrarlanabilir deneme ve sağlayıcı ölçümü farklı sonuçlar üretir.

## Karar

Sürümdeki 30 sentetik üretim istemi sayfa, alan, tür, etiket ve kural beklentileriyle değerlendirilir. Raporda ilk deneme ve en çok üç denemedeki eşleşmeler hesaplanır. Geçerli fakat beklentiyi kaçıran öneri ayrı sonuçtur.

Programlanmış yanıtlar yerelde ve CI'da döngüyü sınar. Referans ölçümü bu istemleri yalnız değerlendirme için açıkça yapılandırılmış kuruluma gönderir. Sağlayıcı ayarları ve kimlik bilgileri rapora yazılmaz. Referans sonucu veya yapılandırılmamış durumu artefakta girer. Başarı eşikleri CI uyarısıdır. Referans çalışması model yedeği olmayan etkin seçimi ölçer ve çalışma sırasında seçimin değiştiğini denetler.

## Sonuçlar

Her istem sonucu incelemeye açıktır. Sentetik deneme referans model başarısı sayılmaz.
