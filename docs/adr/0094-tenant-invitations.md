# 0094 — Tenant davetleri

Durum: Kabul edildi

## Bağlam

Tenant yöneticileri mevcut ve yeni kullanıcılara e-posta ile rol atar. Alıcı üyeliği tek kullanımlık bağlantıyla etkinleştirir. Kullanıcının global girişi kendi kimlik sağlayıcısında kalır.

## Karar

Davet bir üyelik revizyonudur. Kısıtlı DB işlevi, tenant kapsamını ve aktörün güncel üye yönetimi iznini denetleyerek adresi asgari kullanıcı kaydına eşler. Aktif üyeler ve geçerli davetler yer ayırır. Tenant kilidi davet, kabul ve üyelik değişimini sıralar. Kabul aktif koltuk kotasını yeniden denetler.

32 bayt token 48 saat geçerlidir. Tenant ve üye kimlikleri RLS kapsamını ve kayıt yerini seçer. SHA-256 özeti tam token'ı ve alıcının adresini bağlar. Ağ geçidi davet URL'sini admin sayfasına fragment olarak taşır. Kabul normal oturum akışını değiştirmez.

Davet olayına bağlı, sürümlü şifreli teslim zarfı aynı transaction'da yazılır. Yerleşik çekirdek olay tüketicisi zarfı açar ve mevcut bildirim cephesine `invite` şablonunu verir. Yeniden davet eski işi etkisiz kılar.

## Sonuçlar

Kabul, kaldırma ve başarılı teslim şifreli zarfı temizler. Gönderim yeniden denenebilir. Taşıma sağlayıcısının kabulünden hemen sonraki işlem hatası aynı geçerli bağlantıyı yeniden gönderebilir.
